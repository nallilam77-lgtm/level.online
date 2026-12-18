// =========================================================================
// PANEL ADMIN (admin.html) sobre Supabase (desde 2026-11-13; el panel de Firebase se quitó). Pago Móvil que ven
// los clientes: Pagos → dos cuentas guardadas, una en uso (desde 2026-11-15; ver cargarCuentasPm).
// Entra con la sesión de Google de la tienda (js/sesion.js) y solo funciona si la cuenta está en la tabla
// "administradores": la base lo comprueba en cada consulta (RLS y es_admin(), supabase/tienda.sql), así
// que esta página no protege nada por sí sola. Secciones: resumen de ventas (admin_resumen), pedidos en
// vivo (tabla "recargas"), cuentas con sus recargas y fichas (admin_cuentas), ranking del minijuego
// (juego_revision), códigos de creadores con su tasa, pagos y PIN (admin_codigo*, supabase/codigos.sql) y
// espacio de la base con limpieza de semanas viejas (admin_espacio / admin_borrar_viejo). Todo lo que viene de la base se pinta con textContent.
// =========================================================================
(function () {
  const $ = (id) => document.getElementById(id);
  const JUEGOS = {
    freefire: 'Free Fire', bloodstrike: 'Blood Strike', mobilelegends: 'Mobile Legends', roblox: 'Roblox',
    fcmobile: 'FC Mobile', codmobile: 'COD Mobile', clashroyale: 'Clash Royale', giftcards: 'Gift Cards',
    arenabreakout: 'Arena Breakout', arenabreakoutinfinite: 'Arena Breakout Infinite', pubgmobile: 'PUBG Mobile',
    honorofkings: 'Honor of Kings', monsterhunteroutlanders: 'Monster Hunter Outlanders', farlight: 'Farlight 84',
    marvelrivals: 'Marvel Rivals', lordsmobile: 'Lords Mobile', robloxid: 'Roblox por ID', tiktok: 'TikTok',
  };
  const ESTADOS = {
    completado: 'Entregada', en_proceso: 'En proceso', pendiente: 'Recibido', incompleto: 'Pago incompleto',
    en_revision: 'En revisión', problema: 'Con problema', reembolsado: 'Reembolsada',
  };
  const CLAVE_TASA = 'levelup_admin_tasa';
  // Tiendas manuales (supabase/manuales.sql): sin Central One, la recarga la hace el equipo
  const MANUALES = new Set(['fcmobile', 'codmobile', 'clashroyale']);
  let cliente = null;
  let pedidos = [];
  let canal = null;

  const bs = (n) => Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fecha = (iso) => new Date(iso).toLocaleString('es-VE', { timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: true });
  const horaVe = (iso) => new Date(iso).toLocaleTimeString('es-VE', { timeZone: 'America/Caracas', hour: 'numeric', minute: '2-digit', hour12: true });
  function el(tag, clase, texto) {
    const e = document.createElement(tag);
    if (clase) e.className = clase;
    if (texto !== undefined) e.textContent = texto;
    return e;
  }

  // Botón que abre WhatsApp con el cliente (teléfono "+58414…" de la tabla perfiles) y un mensaje listo
  function enlaceWhatsapp(telefono, mensaje) {
    const a = el('a', 'enlace-wa', 'WhatsApp ' + telefono.replace(/^\+58(\d{3})(\d{7})$/, '0$1 $2'));
    a.href = `https://wa.me/${telefono.replace(/\D/g, '')}${mensaje ? '?text=' + encodeURIComponent(mensaje) : ''}`;
    a.target = '_blank';
    a.rel = 'noopener';
    return a;
  }

  // Inicio del día y de la semana (lunes) en Venezuela (UTC-4), como api/_lib/semana.js
  function iniciosVE(ahora = Date.now()) {
    const DIA = 864e5, DESFASE = 4 * 36e5;
    const dia = Math.floor((ahora - DESFASE) / DIA) * DIA;
    const lunes = dia - ((new Date(dia).getUTCDay() + 6) % 7) * DIA;
    return { dia: new Date(dia + DESFASE), semana: new Date(lunes + DESFASE), semanaPasada: new Date(lunes - 7 * DIA + DESFASE) };
  }
  const pagoDentroDe3Dias = (iso) => {
    const t = Date.parse(iso);
    const ahora = Date.now();
    return Number.isFinite(t) && t >= ahora - 3 * 864e5 && t <= ahora;
  };

  // Hora corta para las filas: hoy solo la hora; otro día, también la fecha
  function horaCorta(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const hoy = d >= iniciosVE().dia;
    return d.toLocaleString('es-VE', hoy
      ? { timeZone: 'America/Caracas', hour: '2-digit', minute: '2-digit', hour12: true }
      : { timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: true });
  }

  // Fila compacta (pedidos y pagos): una línea con hora, qué es, monto y estado; al tocarla se abre el
  // detalle. "abiertas" recuerda las que abrió el administrador para que renovar la lista no las cierre.
  const abiertas = new Set();
  function filaCompacta({ clave, hora, titulo, monto, etiqueta, claseEtiqueta, nueva, abrir }) {
    const li = el('li', 'fila' + (nueva ? ' fila--nueva' : ''));
    const det = el('details');
    const resumen = el('summary', 'fila-resumen');
    resumen.append(el('span', 'fila-hora', hora), el('span', 'fila-texto', titulo), el('span', 'fila-monto', monto || ''),
      el('span', 'etiqueta ' + (claseEtiqueta || ''), etiqueta));
    const cuerpo = el('div', 'fila-detalle');
    det.append(resumen, cuerpo);
    if (abrir || (clave && abiertas.has(clave))) det.open = true;
    resumen.addEventListener('click', () => setTimeout(() => {
      if (!clave) return;
      if (det.open) abiertas.add(clave); else abiertas.delete(clave);
    }, 0));
    li.append(det);
    return { li, cuerpo };
  }

  // Lee TODAS las filas de una consulta, de 1000 en 1000 (Supabase no da más de 1000 por vez)
  async function leerTodo(armar) {
    const filas = [];
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await armar().range(desde, desde + 999);
      if (error) throw error;
      filas.push(...(data || []));
      if (!data || data.length < 1000) return filas;
    }
  }
  // Desde cuándo según el periodo elegido (null = todo)
  function desdePeriodo(periodo) {
    if (periodo === 'dia') return iniciosVE().dia;
    if (periodo === '7' || periodo === '30') return new Date(Date.now() - Number(periodo) * 864e5);
    return null;
  }

  function estado(texto, conBoton) {
    $('estadoTexto').textContent = texto;
    $('btnEntrarAdmin').hidden = !conBoton;
    $('panelEstado').hidden = false;
    $('panel').hidden = true;
  }

  // ---------------------------------------------------------------- pestañas
  document.querySelectorAll('[data-seccion]').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('[data-seccion]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    document.querySelectorAll('.seccion').forEach((s) => { s.hidden = s.id !== 'seccion-' + b.dataset.seccion; });
    // Minijuego: el ranking y las fichas por partida / Bs por ficha (vienen con admin_precios)
    if (b.dataset.seccion === 'juego') { cargarJuego(); cargarPrecios().catch(() => {}); }
    if (b.dataset.seccion === 'espacio') cargarEspacio();
    if (b.dataset.seccion === 'operaciones') cargarOperaciones().catch(() => {
      $('listaSalud').replaceChildren(el('li', 'vacio', 'No se pudo completar la revisión. Intenta de nuevo.'));
    });
    if (b.dataset.seccion === 'cuentas') cargarCuentas();
    if (b.dataset.seccion === 'bloqueados') cargarBloqueados().catch(() => {});
    if (b.dataset.seccion === 'soporte') cargarSoporte().catch(() => {});
    if (b.dataset.seccion === 'creadores') { cargarCodigos(); cargarInscripciones(); }
    if (b.dataset.seccion === 'precios') cargarPrecios();
    if (b.dataset.seccion === 'roblox') cargarRoblox();
    if (b.dataset.seccion === 'canjes') cargarCanjes();
    if (b.dataset.seccion === 'sorteo') cargarSorteo().catch(() => {});
    if (b.dataset.seccion === 'eventos') cargarEventos().catch(() => {});
    if (b.dataset.seccion === 'arena') { cargarArena(); cargarDuelos(); }
    if (b.dataset.seccion === 'manuales') cargarManuales();
    if (b.dataset.seccion === 'revision') { cargarRevision(); cargarRuleta().catch(() => {}); }
    if (b.dataset.seccion === 'pagos') cargarPagos();
    // Códigos: qué código se entregó (o falta) en cada pedido de tiendas con código
    if (b.dataset.seccion === 'codigos') cargarCodigosEntregados().catch(() => {});
    if (b.dataset.seccion === 'revisarpagos') cargarPorAprobar().catch(() => {});
    // Recarga rápida: se limpia al abrirla (cada venta empieza de cero)
    if (b.dataset.seccion === 'rapida') reiniciarRapida();
    // Ajustes: cuentas de Pago Móvil, modo de Free Fire y Google Sheets (tabla configuracion)
    if (b.dataset.seccion === 'ajustes') { cargarMantenimiento().catch(() => {}); cargarPagosManual().catch(() => {}); cargarAvisos().catch(() => {}); cargarCuentasPm(); cargarModoFF().catch(() => {}); cargarHojas().catch(() => {}); cargarBinance().catch(() => {}); }
  }));

  // Binance Pay (USDT): Pay ID público + tasa de venta (Bs por USDT). Vacío = método oculto.
  async function cargarBinance() {
    const { data } = await cliente.from('configuracion').select('clave,valor').in('clave', ['binance_pay_id', 'binance_tasa_usdt', 'ganancia_usdt', 'usdt_activo']);
    const de = (c) => (data || []).find((x) => x.clave === c)?.valor;
    $('binancePayId').value = String(de('binance_pay_id') ?? '');
    $('binanceTasa').value = de('binance_tasa_usdt') ?? '';
    $('binanceGanancia').value = de('ganancia_usdt') ?? 4;
    $('binanceActivo').checked = de('usdt_activo') !== false;
  }
  $('formBinance').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const payId = $('binancePayId').value.trim();
    const tasa = parseFloat(String($('binanceTasa').value).replace(',', '.'));
    const gan = parseFloat(String($('binanceGanancia').value).replace(',', '.'));
    const msg = $('mensajeBinance');
    if (payId && !(Number.isFinite(tasa) && tasa > 0)) { msg.textContent = 'Pon la tasa de venta (Bs por 1 USDT).'; return; }
    const ahora = new Date().toISOString();
    const { error } = await cliente.from('configuracion').upsert([
      { clave: 'binance_pay_id', valor: payId, publico: true, actualizado: ahora },
      { clave: 'binance_tasa_usdt', valor: Number.isFinite(tasa) && tasa > 0 ? tasa : null, publico: false, actualizado: ahora },
      { clave: 'ganancia_usdt', valor: Number.isFinite(gan) && gan >= 0 ? gan : 4, publico: false, actualizado: ahora },
      { clave: 'usdt_activo', valor: $('binanceActivo').checked, publico: true, actualizado: ahora },
    ], { onConflict: 'clave' });
    msg.textContent = error ? 'No se pudo guardar.' : (payId ? ($('binanceActivo').checked ? '✅ Binance activo con esa tasa y ganancia.' : 'Binance configurado pero PAUSADO (clientes no lo ven).') : 'Binance oculto (sin Pay ID).');
  });

  // Sorteo de videos: lista de participaciones y marcar los 2 ganadores.
  const RED_SORTEO = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', facebook: 'Facebook', x: 'X', otro: 'Otra' };
  async function cargarSorteo() {
    const lista = $('listaSorteo');
    lista.replaceChildren(el('li', 'vacio', 'Cargando…'));
    const r = await llamarAdmin('sorteo_admin_lista');
    const videos = r.status === 'success' && Array.isArray(r.videos) ? r.videos : [];
    lista.replaceChildren();
    if (!videos.length) { lista.append(el('li', 'vacio', 'Todavía no hay videos participantes.')); return; }
    videos.forEach((v) => {
      const li = el('li', 'pedido');
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', RED_SORTEO[v.red] || v.red), el('span', 'etiqueta ' + (v.ganador ? 'etiqueta--completado' : 'etiqueta--en_proceso'), v.ganador ? '🏆 Ganador' : 'Participando'));
      li.append(cabeza);
      li.append(el('span', '', `Contacto: ${v.contacto || '—'} · ${horaCorta(v.creado)}`));
      const a = el('a', 'enlace-wa', 'Abrir video');
      a.href = v.enlace; a.target = '_blank'; a.rel = 'noopener noreferrer';
      li.append(a);
      const acc = el('div', 'acciones-cuenta');
      acc.append(boton(v.ganador ? 'Quitar ganador' : '🏆 Marcar ganador', 'btn-ver', async (b) => {
        b.disabled = true;
        try {
          await llamarAdmin('sorteo_admin_ganador', { id: v.id, ganador: !v.ganador });
          await cargarSorteo();
        } catch (e) { $('mensajeSorteo').textContent = 'No se pudo actualizar.'; b.disabled = false; }
      }));
      li.append(acc);
      lista.append(li);
    });
  }
  $('btnSorteoRefrescar').addEventListener('click', () => cargarSorteo().catch(() => {}));

  // Eventos: crear/editar con imagen (bucket público "eventos") y activar/desactivar.
  let eventosCache = [];
  async function cargarEventos() {
    const lista = $('listaEventos');
    lista.replaceChildren(el('li', 'vacio', 'Cargando…'));
    const r = await llamarAdmin('eventos_admin_lista');
    eventosCache = r.status === 'success' && Array.isArray(r.eventos) ? r.eventos : [];
    lista.replaceChildren();
    if (!eventosCache.length) { lista.append(el('li', 'vacio', 'No hay eventos. Crea el primero arriba.')); return; }
    eventosCache.forEach((ev) => {
      const li = el('li', 'pedido');
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', ev.titulo), el('span', 'etiqueta ' + (ev.activo ? 'etiqueta--completado' : 'etiqueta--problema'), ev.activo ? 'Activo' : 'Oculto'));
      li.append(cabeza);
      li.append(el('span', '', `${ev.tipo === 'sorteo' ? 'Sorteo' : 'Promo'} · ${ev.premio || 'sin premio'} · ${horaCorta(ev.creado)}`));
      const acc = el('div', 'acciones-cuenta');
      acc.append(boton('Editar', 'btn-ver', () => {
        $('eventoId').value = ev.id; $('eventoTitulo').value = ev.titulo; $('eventoPremio').value = ev.premio || '';
        $('eventoDescripcion').value = ev.descripcion || ''; $('eventoTipo').value = ev.tipo; $('eventoActivo').checked = ev.activo;
        $('mensajeEvento').textContent = 'Editando: ' + ev.titulo + ' (la imagen actual se conserva si no subes otra).';
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }));
      acc.append(boton(ev.activo ? 'Ocultar' : 'Activar', 'btn-ver', async (b) => {
        b.disabled = true;
        await llamarAdmin('eventos_admin_guardar', { id: ev.id, titulo: ev.titulo, descripcion: ev.descripcion, premio: ev.premio, imagen: ev.imagen, tipo: ev.tipo, activo: !ev.activo });
        await cargarEventos();
      }));
      li.append(acc);
      lista.append(li);
    });
  }
  $('btnEventosRefrescar').addEventListener('click', () => cargarEventos().catch(() => {}));
  $('btnEventoNuevo').addEventListener('click', () => {
    $('formEvento').reset(); $('eventoId').value = ''; $('eventoActivo').checked = true; $('mensajeEvento').textContent = '';
  });
  $('formEvento').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const msg = $('mensajeEvento'); const btn = $('btnEventoGuardar');
    const titulo = $('eventoTitulo').value.trim();
    if (!titulo) { msg.textContent = 'Pon un título.'; return; }
    btn.disabled = true; msg.textContent = 'Guardando…';
    try {
      let imagen = null;
      const archivo = $('eventoImagen').files[0];
      if (archivo) {
        msg.textContent = 'Subiendo imagen…';
        const ext = (archivo.type.split('/')[1] || 'webp').replace('jpeg', 'jpg');
        const ruta = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const up = await cliente.storage.from('eventos').upload(ruta, archivo, { contentType: archivo.type, upsert: false });
        if (up.error) { msg.textContent = 'No se pudo subir la imagen: ' + up.error.message; btn.disabled = false; return; }
        imagen = cliente.storage.from('eventos').getPublicUrl(up.data.path).data.publicUrl;
      } else {
        const actual = eventosCache.find((x) => String(x.id) === String($('eventoId').value));
        imagen = actual ? actual.imagen : null;
      }
      const r = await llamarAdmin('eventos_admin_guardar', {
        id: $('eventoId').value || null, titulo, premio: $('eventoPremio').value.trim(),
        descripcion: $('eventoDescripcion').value, imagen, tipo: $('eventoTipo').value, activo: $('eventoActivo').checked,
      });
      if (r.status === 'success') { msg.textContent = '✅ Evento guardado.'; $('formEvento').reset(); $('eventoId').value = ''; $('eventoActivo').checked = true; await cargarEventos(); }
      else msg.textContent = r.message || 'No se pudo guardar.';
    } catch (e) { msg.textContent = 'Error: ' + (e.message || 'intenta de nuevo.'); }
    finally { btn.disabled = false; }
  });

  // ---------------------------------------------------------------- categorías y tarjetas plegables
  // Arriba, una fila de CATEGORÍAS (los .grupo-pestanas de admin.html); solo se ven las subpestañas de la elegida.
  // Cada categoría suma los contadores de sus subpestañas. Al volver a una categoría se abre su última subpestaña.
  (function categorias() {
    const nav = document.querySelector('.pestanas');
    const grupos = [...nav.querySelectorAll('.grupo-pestanas')];
    if (!grupos.length) return;
    nav.classList.add('con-categorias');
    const fila = el('div', 'categorias');
    fila.setAttribute('role', 'tablist');
    fila.setAttribute('aria-label', 'Categorías del panel');
    const ultima = new Map();
    const botones = grupos.map((g) => {
      const b = el('button', '');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      const contador = el('span', 'contador-pestana');
      contador.hidden = true;
      b.append(el('span', '', g.getAttribute('aria-label') || ''), contador);
      b.addEventListener('click', () => {
        const destino = ultima.get(g) || g.querySelector('[data-seccion]');
        if (destino) destino.click();
      });
      fila.append(b);
      return { g, b, contador };
    });
    nav.prepend(fila);
    const elegir = (g) => botones.forEach((x) => { x.g.hidden = x.g !== g; x.b.setAttribute('aria-selected', String(x.g === g)); });
    nav.querySelectorAll('[data-seccion]').forEach((s) => s.addEventListener('click', () => {
      const g = s.closest('.grupo-pestanas');
      ultima.set(g, s);
      elegir(g);
    }));
    const sumar = () => botones.forEach(({ g, contador }) => {
      const total = [...g.querySelectorAll('.contador-pestana')].filter((c) => !c.hidden).reduce((n, c) => n + (parseInt(c.textContent, 10) || 0), 0);
      contador.hidden = !total;
      contador.textContent = total ? String(total) : '';
    });
    grupos.forEach((g) => new MutationObserver(sumar).observe(g, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] }));
    const activa = nav.querySelector('.grupo-pestanas [aria-selected="true"]');
    elegir(activa ? activa.closest('.grupo-pestanas') : grupos[0]);
    sumar();
  })();

  // Tarjetas plegables: dentro de cada sección solo la primera viene abierta; las demás muestran su título y se
  // abren al tocarlo. Lo que el administrador abre o cierra se recuerda en este equipo. Las alarmas nunca se pliegan.
  // Además de la primera, estas vienen abiertas de entrada (por el comienzo de su título)
  const ABIERTAS = {
    'seccion-resumen': ['Ventas'], 'seccion-precios': ['Pedidos esperando stock', 'Paquetes'],
    'seccion-roblox': ['Códigos sin entregar'], 'seccion-creadores': ['Códigos', 'Inscripciones'],
    'seccion-arena': ['Duelos por fichas'], 'seccion-juego': ['Ranking del minijuego'],
  };
  document.querySelectorAll('.seccion').forEach((sec) => {
    [...sec.children].filter((t) => t.classList.contains('tarjeta') && t.getAttribute('role') !== 'alert').forEach((t, i) => {
      const cabeza = [...t.children].find((c) => c.tagName === 'H2' || (c.classList.contains('fila-titulo') && c.querySelector('h2')));
      if (!cabeza) return;
      const h2 = cabeza.tagName === 'H2' ? cabeza : cabeza.querySelector('h2');
      const clave = `plegada:${sec.id}:${((h2.firstChild && h2.firstChild.textContent) || String(i)).trim().slice(0, 40)}`;
      let guardado = null;
      try { guardado = localStorage.getItem(clave); } catch (e) { /* sin almacenamiento */ }
      t.classList.add('plegable');
      cabeza.classList.add('cabeza-plegable');
      h2.tabIndex = 0;
      h2.setAttribute('role', 'button');
      const poner = (plegada) => { t.classList.toggle('plegada', plegada); h2.setAttribute('aria-expanded', String(!plegada)); };
      const titulo = ((h2.firstChild && h2.firstChild.textContent) || '').trim();
      const abiertaDeEntrada = i === 0 || (ABIERTAS[sec.id] || []).some((a) => titulo.startsWith(a));
      poner(guardado === null ? !abiertaDeEntrada : guardado === '1');
      const alternar = () => {
        const plegada = !t.classList.contains('plegada');
        poner(plegada);
        try { localStorage.setItem(clave, plegada ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
      };
      h2.addEventListener('click', alternar);
      h2.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alternar(); } });
    });
  });

  // ---------------------------------------------------------------- resumen
  let ultimoResumen = [];
  function pintarResumen() {
    const filas = ultimoResumen;
    const entregadas = filas.filter((f) => f.estado === 'completado');
    const totalBs = entregadas.reduce((s, f) => s + Number(f.total || 0), 0);
    const tasa = Number($('tasa').value) || 0;
    $('kpiEntregadas').textContent = entregadas.reduce((s, f) => s + f.pedidos, 0).toLocaleString('es-VE');
    $('kpiBs').textContent = bs(totalBs);
    $('kpiUsd').textContent = tasa > 0 ? '$' + (totalBs / tasa).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '–';
    $('kpiRevisar').textContent = filas.filter((f) => f.estado === 'en_revision' || f.estado === 'problema').reduce((s, f) => s + f.pedidos, 0);
    const porJuego = {};
    filas.forEach((f) => {
      const j = porJuego[f.juego] || (porJuego[f.juego] = { entregadas: 0, bs: 0, otras: 0 });
      if (f.estado === 'completado') { j.entregadas += f.pedidos; j.bs += Number(f.total || 0); } else j.otras += f.pedidos;
    });
    const cuerpo = $('tablaJuegos');
    cuerpo.replaceChildren();
    const juegos = Object.keys(porJuego).sort((a, b) => porJuego[b].bs - porJuego[a].bs);
    if (!juegos.length) { const tr = el('tr'); const td = el('td', 'vacio', 'Sin pedidos en este periodo.'); td.colSpan = 4; tr.append(td); cuerpo.append(tr); return; }
    juegos.forEach((j) => {
      const tr = el('tr');
      tr.append(el('td', '', JUEGOS[j] || j), el('td', '', String(porJuego[j].entregadas)), el('td', '', bs(porJuego[j].bs)), el('td', '', String(porJuego[j].otras)));
      cuerpo.append(tr);
    });
  }

  async function cargarResumen() {
    const p = $('periodo').value;
    const desde = p === 'dia' ? iniciosVE().dia : new Date(Date.now() - Number(p) * 864e5);
    const { data, error } = await cliente.rpc('admin_resumen', { p_desde: desde.toISOString() });
    if (error) { console.error(error); return; }
    ultimoResumen = (data || []).map((f) => ({ ...f, pedidos: Number(f.pedidos) || 0 }));
    pintarResumen();
  }
  $('periodo').addEventListener('change', cargarResumen);
  try { $('tasa').value = localStorage.getItem(CLAVE_TASA) || ''; } catch (e) { /* sin almacenamiento */ }
  $('tasa').addEventListener('input', () => { try { localStorage.setItem(CLAVE_TASA, $('tasa').value); } catch (e) { /* sin almacenamiento */ } pintarResumen(); });

  // ---------------------------------------------------------------- saldo de Central One
  // GET /api/juego?accion=saldo_centralone (Vercel tiene las llaves) y el último aviso de saldo que mandó
  // Central One al webhook (configuracion "centralone_saldo": balance.low, deposit.approved…).
  const dolares = (n) => (n === null || n === undefined ? '–' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

  // Libro diario en Google Sheets (configuracion "hojas_ventas"; api/_lib/libro.js). Sin valor = encendido.
  async function cargarHojas() {
    const { data } = await cliente.from('configuracion').select('valor').eq('clave', 'hojas_ventas').maybeSingle();
    const encendido = !(data && data.valor === false);
    $('hojasVentas').checked = encendido;
    $('mensajeHojas').textContent = encendido ? 'Encendido: las ventas se anotan en Supabase y en las hojas.' : 'Apagado: las ventas se anotan solo en Supabase.';
  }
  $('hojasVentas').addEventListener('change', async (ev) => {
    const encender = ev.target.checked;
    const texto = encender
      ? '¿Volver a anotar las ventas en Google Sheets?'
      : '¿Dejar de anotar las ventas en Google Sheets?\n\nTodo sigue guardado en Supabase (Pedidos, Revisión, Creadores) y puedes descargar las ventas en Excel desde Pedidos. Se aplica en menos de 1 minuto.';
    if (!confirm(texto)) { cargarHojas(); return; }
    const { error } = await cliente.from('configuracion').upsert({ clave: 'hojas_ventas', valor: encender, publico: false, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
    if (error) { console.error(error); alert('No se pudo guardar. Intenta de nuevo.'); }
    cargarHojas();
  });

  // Free Fire: directo a Central One o como antes (configuracion "ff_modo"; Vercel lo lee cada 30 s)
  const TEXTO_MODO_FF = { central_one: 'Directo a Central One (sin la hoja)', hoja: 'Como antes (la hoja decide)' };
  async function cargarModoFF() {
    const { data } = await cliente.from('configuracion').select('valor').eq('clave', 'ff_modo').maybeSingle();
    const modo = (data && data.valor) === 'central_one' ? 'central_one' : 'hoja';
    document.querySelectorAll('input[name="modoFF"]').forEach((r) => { r.checked = r.value === modo; });
    $('mensajeModoFF').textContent = `En uso: ${TEXTO_MODO_FF[modo]}.`;
  }
  $('formModoFF').addEventListener('change', async (ev) => {
    const modo = ev.target.value;
    if (!TEXTO_MODO_FF[modo]) return;
    if (!confirm(`¿Cambiar Free Fire a "${TEXTO_MODO_FF[modo]}"?\n\nSe aplica en menos de 1 minuto a las recargas nuevas.`)) { cargarModoFF(); return; }
    const { error } = await cliente.from('configuracion').upsert({ clave: 'ff_modo', valor: modo, publico: false, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
    if (error) { console.error(error); alert('No se pudo guardar. Intenta de nuevo.'); }
    cargarModoFF();
  });
  // Tienda en mantenimiento (configuracion "mantenimiento", publico; js/mantenimiento.js manda a los
  // clientes a /mantenimiento.html). Mientras está encendido, el panel lo avisa arriba.
  async function cargarMantenimiento() {
    const { data } = await cliente.from('configuracion').select('valor').eq('clave', 'mantenimiento').maybeSingle();
    const valor = data && data.valor;
    const activo = !!(valor && valor.activo === true);
    $('mantenimientoActivo').checked = activo;
    $('avisoMantenimiento').hidden = !activo;
    $('mensajeMantenimiento').textContent = activo
      ? `🛠️ En mantenimiento${valor.desde ? ' desde ' + fecha(valor.desde) : ''}: los clientes ven la página de "Estamos mejorando".`
      : '✅ La tienda está abierta.';
  }
  $('mantenimientoActivo').addEventListener('change', async (ev) => {
    const activar = ev.target.checked;
    const texto = activar
      ? '¿Poner la tienda en MANTENIMIENTO?\n\nLos clientes que entren verán "Estamos mejorando la tienda" y el botón para recargar por WhatsApp. No podrán recargar en la web hasta que lo apagues.'
      : '¿Abrir la tienda otra vez?\n\nLos clientes vuelven a recargar en la web al instante.';
    if (!confirm(texto)) { cargarMantenimiento(); return; }
    ev.target.disabled = true;
    const { error } = await cliente.from('configuracion').upsert({ clave: 'mantenimiento', valor: { activo: activar, desde: new Date().toISOString() }, publico: true, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
    ev.target.disabled = false;
    if (error) { console.error(error); alert('No se pudo guardar. Intenta de nuevo.'); }
    cargarMantenimiento();
  });
  $('irMantenimiento').addEventListener('click', () => {
    document.querySelector('[data-seccion="ajustes"]').click();
    $('mantenimientoActivo').focus();
  });

  // Avisos en las tiendas (configuracion "avisos_juegos", publico; los muestra js/aviso-juego.js):
  // { <juego>|todas: { titulo, texto, activo, id } }. Un aviso por juego; el id nuevo en cada cambio hace
  // que vuelva a salir a quien ya cerró el anterior.
  const NOMBRE_AVISO = Object.assign({ todas: 'Todas las tiendas' }, JUEGOS);
  let avisos = {};
  async function cargarAvisos() {
    const { data, error } = await cliente.from('configuracion').select('valor').eq('clave', 'avisos_juegos').maybeSingle();
    const lista = $('listaAvisos');
    if (error) { console.error(error); lista.replaceChildren(el('li', 'vacio', 'No se pudieron cargar los avisos.')); return; }
    avisos = (data && data.valor && typeof data.valor === 'object') ? data.valor : {};
    lista.replaceChildren();
    const juegos = Object.keys(NOMBRE_AVISO).filter((j) => avisos[j] && avisos[j].texto);
    if (!juegos.length) { lista.append(el('li', 'vacio', 'No hay avisos. Escribe uno arriba.')); return; }
    juegos.forEach((j) => {
      const a = avisos[j];
      const li = el('li', 'pedido');
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', `${NOMBRE_AVISO[j]}${a.titulo ? ' · ' + a.titulo : ''}`),
        el('span', 'etiqueta ' + (a.activo ? 'etiqueta--completado' : 'etiqueta--en_revision'), a.activo ? 'Se muestra' : 'Oculto'));
      const acciones = el('div', 'acciones-cuenta');
      acciones.append(
        boton('✏️ Editar', 'btn-ver', () => {
          $('avisoJuego').value = j; $('avisoTitulo').value = a.titulo || ''; $('avisoTexto').value = a.texto || '';
          $('avisoActivo').checked = !!a.activo; $('avisoTexto').focus();
        }),
        boton(a.activo ? 'Ocultar' : 'Mostrar', 'btn-ver', (b) => guardarAvisos({ ...avisos, [j]: { ...a, activo: !a.activo, id: String(Date.now()) } }, b)),
        boton('🗑️ Quitar', 'btn-ver btn-ver--peligro', (b) => {
          if (!confirm(`¿Quitar el aviso de ${NOMBRE_AVISO[j]}?`)) return;
          const resto = { ...avisos }; delete resto[j];
          guardarAvisos(resto, b);
        }));
      li.append(cabeza, el('span', 'precio-detalle', a.texto), acciones);
      lista.append(li);
    });
  }
  async function guardarAvisos(valor, b) {
    if (b) b.disabled = true;
    const { error } = await cliente.from('configuracion').upsert({ clave: 'avisos_juegos', valor, publico: true, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
    if (b) b.disabled = false;
    if (error) { console.error(error); alert('No se pudo guardar. Intenta de nuevo.'); return false; }
    await cargarAvisos();
    return true;
  }
  $('formAviso').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const juego = $('avisoJuego').value;
    const texto = $('avisoTexto').value.trim();
    const msg = $('mensajeAviso');
    if (!NOMBRE_AVISO[juego]) return;
    if (!texto) { msg.textContent = 'Escribe el mensaje del aviso.'; return; }
    if (avisos[juego] && avisos[juego].texto && !confirm(`${NOMBRE_AVISO[juego]} ya tiene un aviso. ¿Reemplazarlo por este?`)) return;
    const aviso = { titulo: $('avisoTitulo').value.trim().slice(0, 80), texto: texto.slice(0, 600), activo: $('avisoActivo').checked, id: String(Date.now()) };
    if (await guardarAvisos({ ...avisos, [juego]: aviso }, $('btnAviso'))) {
      msg.textContent = aviso.activo ? `✅ Listo: el aviso ya sale en ${NOMBRE_AVISO[juego]}.` : '✅ Guardado (oculto).';
      $('avisoTitulo').value = ''; $('avisoTexto').value = ''; $('avisoActivo').checked = true;
    }
  });

  async function cargarSaldo() {
    const caja = $('cuentasSaldo');
    try {
      const { data: s } = await cliente.auth.getSession();
      const res = await fetch('/api/juego?accion=saldo_centralone', { headers: { Authorization: 'Bearer ' + ((s && s.session && s.session.access_token) || '') } });
      const r = await res.json();
      if (r.status !== 'success') throw new Error(r.message || 'sin saldo');
      caja.replaceChildren(...(r.cuentas || []).map((c) => {
        const bloque = el('div', 'cuenta-saldo');
        if (r.cuentas.length > 1) bloque.append(el('small', 'cuenta-saldo__juegos', 'Llave de ' + c.juegos.join(', ')));
        if (c.error) { bloque.append(el('p', 'nota', '⚠️ ' + c.error)); return bloque; }
        const kpis = el('div', 'kpis');
        const kpi = (titulo, valor, clase) => { const k = el('div', 'kpi' + (clase ? ' ' + clase : '')); k.append(el('small', '', titulo), el('strong', '', dolares(valor))); return k; };
        kpis.append(kpi('Disponible', c.disponible, c.disponible !== null && c.disponible < 30 ? 'kpi--aviso' : ''), kpi('Retenido', c.retenido), kpi('Total', c.total));
        bloque.append(kpis);
        return bloque;
      }));
      if (!(r.cuentas || []).length) caja.replaceChildren(el('p', 'nota', 'Vercel no tiene llaves de Central One.'));
    } catch (e) {
      caja.replaceChildren(el('p', 'nota', 'No se pudo leer el saldo. Toca Actualizar.'));
    }
    // Último aviso de saldo (webhook)
    const { data } = await cliente.from('configuracion').select('valor').eq('clave', 'centralone_saldo').maybeSingle();
    const a = data && data.valor;
    const alerta = $('alertaSaldo');
    alerta.hidden = !a;
    if (!a) return;
    alerta.className = 'alerta-saldo' + (a.evento === 'balance.low' ? ' alerta-saldo--baja' : a.evento === 'deposit.rejected' ? ' alerta-saldo--baja' : ' alerta-saldo--ok');
    alerta.textContent = a.evento === 'balance.low'
      ? `🚨 Saldo bajo: quedaban ${dolares(a.disponible)} (tu mínimo es ${dolares(a.umbral)}) · ${fecha(a.fecha)}. Recarga saldo para que no fallen las ventas.`
      : a.evento === 'deposit.rejected'
        ? `❌ Central One rechazó un depósito · ${fecha(a.fecha)}${a.motivo ? ': ' + a.motivo : ''}`
        : `✅ Saldo acreditado${a.monto !== null ? ': ' + dolares(a.monto) : ''}${a.disponible !== null ? ` · disponible ${dolares(a.disponible)}` : ''} · ${fecha(a.fecha)}`;
  }
  $('actualizarSaldo').addEventListener('click', cargarSaldo);

  // ---------------------------------------------------------------- alarma de referencias
  // supabase/pagos.sql (pagos_anotar_intento): 20 o más referencias distintas que no existen en 10 minutos
  // = alguien puede estar adivinando los últimos 6 dígitos. Se revisa cada minuto con el panel abierto.
  async function cargarAlarma() {
    const { data } = await cliente.from('configuracion').select('valor').eq('clave', 'alarma_referencias').maybeSingle();
    const a = data && data.valor;
    const activa = !!(a && a.desde);
    $('alarmaReferencias').hidden = !activa;
    if (!activa) return;
    $('alarmaTexto').textContent = `Desde ${fecha(a.desde)} hasta ${fecha(a.hasta)} escribieron ${a.total} referencias que no existen `
      + `(hasta ${a.pico} distintas en 10 minutos). Puede ser alguien adivinando los últimos 6 dígitos para usar el pago de otro cliente. `
      + 'Cada conexión ya queda bloqueada 1 hora después de 15 fallos. Si un cliente reclama que su pago "ya fue usado", revisa en Pedidos las recargas de esas horas.';
  }
  $('alarmaVisto').addEventListener('click', async () => {
    const { error } = await cliente.from('configuracion').update({ valor: {} }).eq('clave', 'alarma_referencias');
    if (error) { alert(textoError(error, 'No se pudo apagar la alarma.')); return; }
    $('alarmaReferencias').hidden = true;
  });
  setInterval(() => { if (cliente && document.visibilityState === 'visible') cargarAlarma().catch(() => {}); }, 60000);

  // ---------------------------------------------------------------- vigilante (supabase/vigilante.sql)
  const ICONO_ALERTA = { pago_libre: '💸', usado_a_mano: '✋', pago_sin_recarga: '❗', cobro_trabado: '⏸️', doble: '⚠️', revision: '🔧', en_proceso: '⏳', esperando: '🕐', referencias: '🛡️', comision_no_entregada: '💰', riesgo_creador: '⚠️' };
  async function cargarVigilante() {
    const { data, error } = await cliente.rpc('admin_alertas', { p_vistas: false });
    const lista = $('listaVigilante');
    if (error) { lista.replaceChildren(el('li', 'vacio', 'No se pudo cargar. ¿Ya corriste supabase/vigilante.sql?')); return; }
    const alertas = data || [];
    $('contadorVigilante').hidden = !alertas.length;
    $('contadorVigilante').textContent = alertas.length;
    $('btnVigilanteTodas').hidden = alertas.length < 2;
    lista.replaceChildren();
    if (!alertas.length) { lista.append(el('li', 'vacio', '✅ Todo en orden: nada raro en pagos ni recargas.')); return; }
    alertas.forEach((a) => {
      const { li, cuerpo } = filaCompacta({ clave: 'alerta:' + a.id, hora: horaCorta(a.creada), titulo: `${ICONO_ALERTA[a.tipo] || '🔎'} ${a.titulo}`,
        monto: '', etiqueta: a.tipo === 'doble' || a.tipo === 'pago_sin_recarga' ? 'Urgente' : 'Revisar', claseEtiqueta: a.tipo === 'doble' || a.tipo === 'pago_sin_recarga' ? 'etiqueta--problema' : 'etiqueta--pendiente' });
      cuerpo.append(el('span', '', a.detalle || ''));
      const acciones = el('div', 'acciones-cuenta');
      acciones.append(boton('✅ Ya lo revisé', 'btn-ver', async (b) => {
        b.disabled = true;
        const { error: e } = await cliente.rpc('admin_alerta_vista', { p_id: a.id });
        if (e) { b.disabled = false; alert(textoError(e, 'No se pudo.')); return; }
        cargarVigilante();
      }));
      cuerpo.append(acciones);
      lista.append(li);
    });
  }
  $('btnVigilanteTodas').addEventListener('click', async () => {
    if (!confirm('¿Marcar todas las alertas como revisadas?')) return;
    const { error } = await cliente.rpc('admin_alerta_vista', { p_id: null });
    if (error) { alert(textoError(error, 'No se pudo.')); return; }
    cargarVigilante();
  });
  setInterval(() => { if (cliente && document.visibilityState === 'visible') cargarVigilante().catch(() => {}); }, 60000);

  // ---------------------------------------------------------------- control operativo, conciliación y auditoría (supabase/operaciones_admin.sql)
  const ETIQUETA_SALUD = {
    ok: ['En orden', 'etiqueta--completado'],
    info: ['Activo', 'etiqueta--pendiente'],
    aviso: ['Revisar', 'etiqueta--pendiente'],
    error: ['Atención', 'etiqueta--problema'],
  };
  const ETIQUETA_HALLAZGO = {
    error: ['Urgente', 'etiqueta--problema'],
    aviso: ['Revisar', 'etiqueta--pendiente'],
  };
  const ACCIONES_AUDITORIA = {
    cambio_estado_solicitud: 'Cambio en solicitud de pago',
    cambio_estado_recarga: 'Cambio de estado de recarga',
    pago_creador: 'Pago a creador',
    cambio_codigo_creador: 'Cambio de código de creador',
  };

  function pintarSalud(data) {
    const lista = $('listaSalud');
    lista.replaceChildren();
    for (const check of data?.checks || []) {
      const [etiqueta, clase] = ETIQUETA_SALUD[check.estado] || ['Revisar', 'etiqueta--pendiente'];
      const { li, cuerpo } = filaCompacta({
        clave: `salud:${check.clave}`, hora: horaCorta(data.revisado), titulo: check.titulo,
        monto: '', etiqueta, claseEtiqueta: clase, abrir: check.estado === 'error' || check.estado === 'aviso',
      });
      cuerpo.append(el('span', '', check.detalle || ''));
      lista.append(li);
    }
    if (!lista.children.length) lista.append(el('li', 'vacio', 'No llegaron comprobaciones de salud.'));
  }

  function pintarConciliacion(data) {
    const resumen = data?.resumen || {};
    $('opPedidos').textContent = Number(resumen.pedidos || 0).toLocaleString('es-VE');
    $('opEntregadas').textContent = Number(resumen.entregadas || 0).toLocaleString('es-VE');
    $('opVentasBs').textContent = `${bs(resumen.ventasBs)} Bs`;
    $('opComisionUsd').textContent = dolares(resumen.comisionUsdRegistrada);
    $('notaConciliacionResumen').textContent =
      `Pagos recibidos en el periodo: ${Number(resumen.pagosRecibidos || 0).toLocaleString('es-VE')} (${bs(resumen.montoPagosBs)} Bs). `
      + `Solicitudes pendientes: ${Number(resumen.solicitudesPendientes || 0).toLocaleString('es-VE')}. `
      + `Comisión creador pendiente: ${dolares(resumen.comisionesPendientesUsd)} · pagada históricamente: ${dolares(resumen.comisionesPagadasUsd)}.`;

    const lista = $('listaConciliacion');
    lista.replaceChildren();
    const hallazgos = Array.isArray(data?.hallazgos) ? data.hallazgos : [];
    if (!hallazgos.length) {
      lista.append(el('li', 'vacio', '✅ Sin diferencias detectadas en este periodo.'));
      return;
    }
    for (const h of hallazgos) {
      const [etiqueta, clase] = ETIQUETA_HALLAZGO[h.nivel] || ['Revisar', 'etiqueta--pendiente'];
      const { li, cuerpo } = filaCompacta({
        clave: `conciliacion:${h.tipo}:${h.creado}`, hora: horaCorta(h.creado), titulo: h.titulo,
        monto: '', etiqueta, claseEtiqueta: clase, abrir: h.nivel === 'error',
      });
      cuerpo.append(el('span', '', h.detalle || ''));
      lista.append(li);
    }
  }

  function pintarAuditoria(data) {
    const lista = $('listaAuditoria');
    lista.replaceChildren();
    const eventos = Array.isArray(data) ? data : [];
    if (!eventos.length) {
      lista.append(el('li', 'vacio', 'Todavía no hay acciones importantes registradas.'));
      return;
    }
    for (const a of eventos) {
      const { li, cuerpo } = filaCompacta({
        clave: `auditoria:${a.id}`, hora: horaCorta(a.creado),
        titulo: `${ACCIONES_AUDITORIA[a.accion] || a.accion} · ${a.entidadId || ''}`,
        monto: '', etiqueta: a.actor || a.rol || 'Sistema', claseEtiqueta: 'etiqueta--pendiente',
      });
      const detalle = a.detalle && typeof a.detalle === 'object' ? JSON.stringify(a.detalle) : '';
      cuerpo.append(el('span', '', detalle));
      lista.append(li);
    }
  }

  const ETIQUETA_ERROR_RUNTIME = {
    abierto: ['Abierto', 'etiqueta--problema'],
    revisando: ['En revisión', 'etiqueta--pendiente'],
    resuelto: ['Resuelto', 'etiqueta--completado'],
  };
  function pintarErroresRuntime(data) {
    const lista = $('listaErroresRuntime');
    lista.replaceChildren();
    const errores = Array.isArray(data) ? data : [];
    if (!errores.length) {
      lista.append(el('li', 'vacio', '✅ No hay errores en este filtro.'));
      return;
    }
    for (const e of errores) {
      const [estadoTexto, estadoClase] = ETIQUETA_ERROR_RUNTIME[e.estado] || ['Abierto', 'etiqueta--problema'];
      const { li, cuerpo } = filaCompacta({
        clave: `error-runtime:${e.fingerprint}`,
        hora: horaCorta(e.ultima),
        titulo: `${e.endpoint} · ${e.fase} · ${e.categoria}`,
        monto: `${Number(e.ocurrencias || 1)}×`,
        etiqueta: estadoTexto,
        claseEtiqueta: estadoClase,
        abrir: e.estado === 'abierto',
      });
      cuerpo.append(
        el('span', '', e.mensaje || 'Sin detalle'),
        el('span', '', `Primero: ${fecha(e.primera)} · Último: ${fecha(e.ultima)} · Versión: ${e.version || 'desconocida'}`),
        el('strong', '', `Sugerencia: ${e.sugerencia || 'Revisar los Logs de Vercel.'}`),
      );
      if (e.nota_admin) cuerpo.append(el('span', '', `Nota: ${e.nota_admin}`));
      const acciones = el('div', 'acciones-cuenta');
      const cambiar = async (accion) => {
        let nota = null;
        if (accion === 'resuelto') {
          nota = prompt('¿Qué solución aplicaste? (opcional)', e.nota_admin || '');
          if (nota === null) return;
        }
        const { error } = await cliente.rpc('admin_error_runtime_resolver', {
          p_fingerprint: e.fingerprint, p_accion: accion, p_nota: nota,
        });
        if (error) { alert(textoError(error, 'No se pudo actualizar el error.')); return; }
        await Promise.all([cargarErroresRuntime(), cargarAuditoriaRuntime()]);
      };
      if (e.estado === 'abierto') acciones.append(
        boton('👀 Revisando', 'btn-ver', (b) => { b.disabled = true; cambiar('revisando').catch(() => alert('No se pudo actualizar este error.')).finally(() => { b.disabled = false; }); }),
      );
      if (e.estado !== 'resuelto') acciones.append(
        boton('✅ Marcar resuelto', 'btn-ver', (b) => { b.disabled = true; cambiar('resuelto').catch(() => alert('No se pudo actualizar este error.')).finally(() => { b.disabled = false; }); }),
      );
      if (e.estado === 'resuelto') acciones.append(
        boton('↩️ Reabrir', 'btn-ver', (b) => { b.disabled = true; cambiar('reabrir').catch(() => alert('No se pudo reabrir este error.')).finally(() => { b.disabled = false; }); }),
      );
      cuerpo.append(acciones);
      lista.append(li);
    }
  }

  async function cargarErroresRuntime() {
    const { data, error } = await cliente.rpc('admin_errores_runtime', {
      p_estado: $('filtroErroresRuntime').value || 'abierto', p_limite: 50,
    });
    const lista = $('listaErroresRuntime');
    if (error) {
      lista.replaceChildren(el('li', 'vacio', 'No se pudo cargar. Ejecuta la versión actualizada de supabase/operaciones_admin.sql.'));
      return;
    }
    pintarErroresRuntime(data);
  }

  async function cargarAuditoriaRuntime() {
    const { data, error } = await cliente.rpc('admin_operaciones_auditoria', { p_limite: 50 });
    if (error) { $('listaAuditoria').replaceChildren(el('li', 'vacio', 'No se pudo cargar la auditoría.')); return; }
    pintarAuditoria(data);
  }

  async function cargarOperaciones() {
    $('listaSalud').replaceChildren(el('li', 'vacio', 'Revisando…'));
    $('listaConciliacion').replaceChildren(el('li', 'vacio', 'Conciliando…'));
    $('listaAuditoria').replaceChildren(el('li', 'vacio', 'Cargando auditoría…'));
    $('listaErroresRuntime').replaceChildren(el('li', 'vacio', 'Agrupando errores…'));
    const dias = Number($('periodoConciliacion').value) || 1;
    const [salud, conciliacion, auditoria, errores, version, preciosVercel] = await Promise.all([
      cliente.rpc('admin_operaciones_salud'),
      cliente.rpc('admin_conciliacion', { p_dias: dias }),
      cliente.rpc('admin_operaciones_auditoria', { p_limite: 50 }),
      cliente.rpc('admin_errores_runtime', { p_estado: $('filtroErroresRuntime').value || 'abierto', p_limite: 50 }),
      fetch('/api/version', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).catch(() => null),
      fetch('/api/juego?juego=freefire&accion=precios', { cache: 'no-store' }).then(async (r) => ({
        ok: r.ok, data: await r.json().catch(() => ({})),
      })).catch(() => ({ ok: false, data: {} })),
    ]);

    if (salud.error) $('listaSalud').replaceChildren(el('li', 'vacio', 'No se pudo leer. Ejecuta supabase/operaciones_admin.sql en Supabase.'));
    else {
      const catalogo = Array.isArray(preciosVercel.data?.catalogo) ? preciosVercel.data.catalogo : [];
      const preciosOk = preciosVercel.ok && preciosVercel.data?.status === 'success' && catalogo.length > 0;
      pintarSalud({
        ...salud.data,
        checks: [
          ...(salud.data?.checks || []),
          {
            clave: 'vercel_precios',
            estado: preciosOk ? 'ok' : 'error',
            titulo: 'Vercel → Supabase (precios Free Fire)',
            detalle: preciosOk ? `La tienda respondió y entregó ${catalogo.length} paquete(s).` : 'El endpoint de precios no respondió correctamente; revisa los Logs de Vercel.',
          },
        ],
      });
    }
    if (conciliacion.error) $('listaConciliacion').replaceChildren(el('li', 'vacio', 'No se pudo conciliar. Revisa que la migración esté instalada.'));
    else pintarConciliacion(conciliacion.data);
    if (auditoria.error) $('listaAuditoria').replaceChildren(el('li', 'vacio', 'No se pudo cargar la auditoría.'));
    else pintarAuditoria(auditoria.data);
    if (errores.error) $('listaErroresRuntime').replaceChildren(el('li', 'vacio', 'No se pudo cargar. Ejecuta la versión actualizada de supabase/operaciones_admin.sql.'));
    else pintarErroresRuntime(errores.data);
    $('opVersion').textContent = version?.version
      ? `Vercel activo: ${String(version.version).slice(0, 12)} · revisado ${fecha(salud.data?.revisado)}`
      : 'No se pudo confirmar la versión activa de Vercel.';
  }
  $('actualizarOperaciones').addEventListener('click', () => cargarOperaciones().catch(() => {
    $('listaSalud').replaceChildren(el('li', 'vacio', 'No se pudo completar la revisión. Intenta de nuevo.'));
  }));
  $('periodoConciliacion').addEventListener('change', () => cargarOperaciones().catch(() => {}));
  $('filtroErroresRuntime').addEventListener('change', () => cargarErroresRuntime().catch(() => {}));

  // Avisos del vigilante en este equipo (Web Push; sw.js los muestra). Misma suscripción que la Arena.
  const base64aBytes = (b64) => Uint8Array.from(atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  async function estadoAvisosAdmin() {
    const b = $('btnAvisosAdmin');
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) { b.hidden = true; return null; }
    const reg = await navigator.serviceWorker.register('/sw.js').catch(() => null);
    if (!reg) { b.hidden = true; return null; }
    const ya = await reg.pushManager.getSubscription();
    if (ya && Notification.permission === 'granted') { b.textContent = '🔔 Avisos activos'; b.disabled = true; await guardarSuscripcionAdmin(ya); }
    return reg;
  }
  async function guardarSuscripcionAdmin(sus) {
    const { data: s } = await cliente.auth.getSession();
    await fetch('/api/juego?accion=arena_push', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ((s && s.session && s.session.access_token) || '') },
      body: JSON.stringify(sus.toJSON()),
    }).catch(() => {});
  }
  $('btnAvisosAdmin').addEventListener('click', async () => {
    const b = $('btnAvisosAdmin');
    const reg = await estadoAvisosAdmin();
    if (!reg) { alert('Este navegador no permite avisos. En iPhone, instala la tienda como app y abre el panel desde ahí.'); return; }
    if (b.disabled) return;
    const permiso = await Notification.requestPermission();
    if (permiso !== 'granted') { alert('Sin permiso no te puedo avisar. Actívalo en los permisos del navegador.'); return; }
    try {
      const conf = await (await fetch('/api/juego?accion=arena_config', { cache: 'no-store' })).json();
      const sus = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64aBytes(conf.push) });
      await guardarSuscripcionAdmin(sus);
      b.textContent = '🔔 Avisos activos';
      b.disabled = true;
    } catch (e) {
      alert('No se pudieron activar los avisos en este equipo.');
    }
  });

  // ---------------------------------------------------------------- pedidos
  // Motivo de Central One (failure.code / failure.action) para el administrador
  const MOTIVO_ADMIN = {
    invalid_player: 'ID inválido o de otra región', not_eligible: 'La cuenta no puede recibir ese producto',
    quantity_not_supported: 'Cantidad no permitida', price_changed: 'Cambió el precio', out_of_stock: 'Sin stock en Central One',
    provider_unavailable: 'Proveedor caído o en mantenimiento', provider_rejected: 'El proveedor la rechazó',
    cancelled: 'Cancelada', unknown: 'Motivo desconocido',
  };
  const ACCION_ADMIN = {
    fix_and_retry: 'corrige el dato y vuelve a comprar', do_not_retry: 'no la reintentes: cambia el producto o devuelve el pago',
    retry_later: 'reintenta más tarde', contact_support: 'escribe a soporte de Central One con el reference_code',
  };
  // Correo de la cuenta con que se hizo cada pedido (admin_correos, supabase/tienda.sql): id de usuario → correo
  const correos = new Map();
  async function cargarCorreos(lista) {
    const faltan = [...new Set((lista || []).map((p) => p.usuario).filter((u) => u && !correos.has(u)))];
    for (let i = 0; i < faltan.length; i += 500) {
      const { data, error } = await cliente.rpc('admin_correos', { p_ids: faltan.slice(i, i + 500) });
      if (error) { console.error(error); return; }
      for (const f of data || []) correos.set(f.id, f.correo);
    }
  }
  const correoDe = (p) => (p.usuario ? correos.get(p.usuario) || 'con cuenta' : 'sin cuenta');

  function tarjetaPedido(p, nuevo, abrir) {
    const { li, cuerpo } = filaCompacta({
      clave: 'pedido:' + p.id_pedido, hora: horaCorta(p.creado), titulo: `${JUEGOS[p.juego] || p.juego} · ${p.paquete}`,
      monto: p.precio ? `${bs(p.precio)} Bs` : '', etiqueta: ESTADOS[p.estado] || p.estado, claseEtiqueta: 'etiqueta--' + p.estado,
      nueva: nuevo, abrir,
    });
    cuerpo.append(
      el('span', '', `Cuenta: ${p.cuenta}`),
      el('span', '', `${p.precio ? `${bs(p.precio)} Bs` : 'Sin precio'}${p.referencia ? ` · ref. …${p.referencia}` : ''}`),
      el('span', '', `${fecha(p.creado)} · ${correoDe(p)}`),
      el('span', '', `Pedido ${p.id_pedido}`),
    );
    if (p.motivo_fallo) {
      cuerpo.append(el('span', 'motivo-fallo', `Central One: ${MOTIVO_ADMIN[p.motivo_fallo] || p.motivo_fallo}${ACCION_ADMIN[p.motivo_accion] ? ` → ${ACCION_ADMIN[p.motivo_accion]}` : ''}`));
    }
    return li;
  }

  function pintarPedidos(nuevoId) {
    const filtro = $('filtroEstado').value;
    const texto = $('buscar').value.trim().toLowerCase();
    const lista = $('listaPedidos');
    lista.replaceChildren();
    const visibles = pedidos.filter((p) => (!filtro || p.estado === filtro)
      && (!texto || [p.cuenta, p.paquete, p.referencia, p.id_pedido, JUEGOS[p.juego], correos.get(p.usuario)].join(' ').toLowerCase().includes(texto)));
    $('cuentaPedidos').textContent = `${visibles.length} ${visibles.length === 1 ? 'pedido' : 'pedidos'}`;
    if (!visibles.length) { lista.append(el('li', 'vacio', 'No hay pedidos con ese filtro.')); return; }
    // Buscando con pocos resultados: se abren solos
    const abrir = !!texto && visibles.length <= 3;
    const trozo = document.createDocumentFragment();
    visibles.forEach((p) => trozo.append(tarjetaPedido(p, p.id_pedido === nuevoId, abrir)));
    lista.append(trozo);
  }

  async function cargarPedidos() {
    $('cuentaPedidos').textContent = 'Cargando…';
    const desde = desdePeriodo($('periodoPedidos').value);
    try {
      pedidos = await leerTodo(() => {
        let q = cliente.from('recargas')
          .select('id_pedido,juego,cuenta,paquete,precio,referencia,estado,creado,usuario,motivo_fallo,motivo_accion')
          .order('creado', { ascending: false });
        if (desde) q = q.gte('creado', desde.toISOString());
        return q;
      });
      await cargarCorreos(pedidos);
    } catch (error) {
      console.error(error);
      $('cuentaPedidos').textContent = '';
      $('listaPedidos').replaceChildren(el('li', 'vacio', 'No se pudieron cargar los pedidos.'));
      return;
    }
    pintarPedidos();
  }
  $('periodoPedidos').addEventListener('change', cargarPedidos);
  $('filtroEstado').addEventListener('change', () => pintarPedidos());
  $('buscar').addEventListener('input', () => pintarPedidos());

  // En vivo: pedidos nuevos y cambios de estado (Realtime respeta el permiso de administrador)
  function escuchar() {
    if (canal) cliente.removeChannel(canal);
    canal = cliente.channel('admin-recargas')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'recargas' }, (cambio) => {
        const n = cambio.new;
        if (!n || !n.id_pedido) return;
        const i = pedidos.findIndex((p) => p.id_pedido === n.id_pedido);
        if (i >= 0) pedidos[i] = Object.assign({}, pedidos[i], n); else pedidos.unshift(n);
        pintarPedidos(n.id_pedido);
        if (n.usuario && !correos.has(n.usuario)) cargarCorreos([n]).then(() => pintarPedidos(n.id_pedido)).catch(() => {});
        cargarResumen();
        // Pedido nuevo de una tienda manual: la pestaña Manuales (y su contador) se pone al día
        if (MANUALES.has(n.juego)) cargarManuales().catch(() => {});
      })
      .subscribe();
  }

  // ---------------------------------------------------------------- minijuego
  // ---------------------------------------------------------------- Duelo de Acero (juego privado)
  // Tu código de supabase/juego-enlaces.sql: solo con él se CREAN salas; cada sala da su propio enlace para
  // invitar. El servidor del juego (Cloudflare) revisa el código al crear la sala.
  const URL_JUEGO = 'https://www.levelupstore.online/juego/?c=';
  const enlaceJuego = (codigo) => URL_JUEGO + codigo;
  let miEnlaceJuego = null;
  async function miEnlace() {
    if (miEnlaceJuego) return miEnlaceJuego;
    const { data, error } = await cliente.rpc('admin_juego_mi_enlace');
    if (error || !data) throw error || new Error('sin enlace');
    miEnlaceJuego = data;
    return data;
  }
  $('btnCrearPartida').addEventListener('click', async () => {
    const ventana = window.open('about:blank', '_blank');   // se abre ya (si no, el navegador la bloquea)
    try {
      const url = enlaceJuego(await miEnlace()) + '&nueva=1';   // nueva=1: la página crea la sala sola
      if (ventana) ventana.location.href = url; else location.href = url;
    } catch (err) {
      if (ventana) ventana.close();
      alert(textoError(err, 'No se pudo abrir el juego. ¿Ya corriste supabase/juego-enlaces.sql?'));
    }
  });

  async function cargarJuego() {
    const s = iniciosVE();
    const pasada = $('semanaJuego').value === 'pasada';
    const { data, error } = await cliente.rpc('juego_revision', {
      p_desde: (pasada ? s.semanaPasada : s.semana).toISOString(), p_hasta: pasada ? s.semana.toISOString() : null, p_limite: 10,
    });
    const lista = $('listaJuego');
    lista.replaceChildren();
    if (error) { lista.append(el('li', 'vacio', 'No se pudo cargar el ranking.')); return; }
    if (!data || !data.length) { lista.append(el('li', 'vacio', 'Nadie ha jugado en esa semana.')); return; }
    data.forEach((f) => {
      const li = el('li');
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', `${f.puesto}. ${f.nombre || f.correo} · ${Number(f.puntos).toLocaleString('es-VE')} pts`));
      if (f.revisar) cabeza.append(el('span', 'etiqueta etiqueta--revisar', 'Revisar'));
      const st = f.stats || {};
      li.append(cabeza,
        el('span', '', `Mejor partida: ${f.segundos} s · atrapó ${st.atrapados ?? '?'} y se le escaparon ${st.escapados ?? '?'} · ${st.golpes ?? '?'} golpes`),
        el('span', '', `${f.partidas_validas} partidas válidas, ${f.partidas_invalidas} inválidas · ${fecha(f.terminada)}`),
        el('span', '', f.correo));
      const acciones = el('div', 'acciones-cuenta');
      if (f.telefono) {
        const premio = f.puesto === 1 ? '¡Ganaste la Lluvia de Diamantes de la semana! ' : '';
        acciones.append(enlaceWhatsapp(f.telefono, `Hola${f.nombre ? ' ' + f.nombre.split(' ')[0] : ''}, te escribimos de Level Up. ${premio}`.trim()));
      } else acciones.append(el('span', 'sin-telefono', 'Sin WhatsApp'));
      li.append(acciones);
      lista.append(li);
    });
  }
  $('semanaJuego').addEventListener('change', cargarJuego);

  // ---------------------------------------------------------------- espacio
  // La base decide qué se puede borrar y protege esta semana y la pasada (supabase/tienda.sql)
  const LIMITE_PLAN = 500 * 1024 * 1024;
  const TABLAS = {
    recargas: 'Pedidos', fidelidad: 'Fidelidad', fidelidad_usos: 'Usos de fidelidad', ventas_paquetes: 'Ventas por paquete',
    juego_partidas: 'Partidas del minijuego', juego_movimientos: 'Movimientos de fichas', juego_fichas: 'Saldos de fichas',
    juego_ajustes: 'Ajustes del minijuego', limites: 'Bloqueos por intentos', configuracion: 'Configuración',
    administradores: 'Administradores', pagos_recibidos: 'Pagos recibidos (sin uso)',
  };
  const BORRABLES = {
    juego_partidas: 'Partidas terminadas del minijuego',
    juego_movimientos: 'Gasto de fichas en partidas',
    limites: 'Bloqueos por intentos ya vencidos',
  };
  const tamano = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' kB');

  function fechaCorte() {
    return new Date(iniciosVE().semanaPasada.getTime() - Number($('antesDe').value) * 7 * 864e5);
  }

  async function cargarEspacio() {
    const { data, error } = await cliente.rpc('admin_espacio', { p_antes: fechaCorte().toISOString() });
    const lista = $('listaBorrar');
    if (error || !data) {
      console.error(error);
      $('textoEspacio').textContent = 'No se pudo leer';
      lista.replaceChildren(el('li', 'vacio', 'No se pudo leer el espacio.'));
      return;
    }
    const pct = Math.min(100, (Number(data.total) / LIMITE_PLAN) * 100);
    $('barraEspacio').style.width = pct.toFixed(1) + '%';
    $('medidorEspacio').setAttribute('aria-valuenow', pct.toFixed(1));
    $('medidorEspacio').classList.toggle('medidor--alto', pct >= 80);
    $('textoEspacio').textContent = `${tamano(Number(data.total))} usados (${pct.toFixed(1)} %)`;
    $('kpiBase').textContent = tamano(Number(data.total));
    $('kpiConexiones').textContent = `${Number(data.conexiones) || 0} / ${Number(data.conexiones_max) || '?'}`;
    $('kpiVersion').textContent = String(data.version || '–');

    const cuerpo = $('tablaEspacio');
    cuerpo.replaceChildren();
    (data.tablas || []).forEach((t) => {
      const tr = el('tr');
      tr.append(el('td', '', TABLAS[t.tabla] || t.tabla), el('td', '', tamano(Number(t.bytes))), el('td', '', Number(t.filas).toLocaleString('es-VE')));
      cuerpo.append(tr);
    });

    lista.replaceChildren();
    Object.keys(BORRABLES).forEach((tabla) => {
      const n = Number((data.borrables || {})[tabla]) || 0;
      const li = el('li', 'pedido');
      const fila = el('div', 'borrar-fila');
      const texto = el('div', 'pedido-cabeza');
      texto.append(el('strong', '', `${BORRABLES[tabla]} · ${n.toLocaleString('es-VE')}`));
      const boton = el('button', 'btn btn--peligro', 'Borrar');
      boton.type = 'button';
      boton.disabled = n === 0;
      boton.addEventListener('click', () => borrarViejo(tabla, n, boton));
      fila.append(texto, boton);
      li.append(fila);
      lista.append(li);
    });
  }

  async function borrarViejo(tabla, n, boton) {
    if (!confirm(`¿Borrar ${n.toLocaleString('es-VE')} filas de "${BORRABLES[tabla]}"?\n\nNo se puede deshacer.`)) return;
    boton.disabled = true;
    const { data, error } = await cliente.rpc('admin_borrar_viejo', { p_tabla: tabla, p_antes: fechaCorte().toISOString() });
    if (error) console.error(error);
    $('espacioMensaje').textContent = error
      ? 'No se pudo borrar. Intenta de nuevo.'
      : `✅ Borradas ${Number(data || 0).toLocaleString('es-VE')} filas. El tamaño baja poco a poco: Supabase reutiliza ese espacio.`;
    cargarEspacio();
  }
  $('antesDe').addEventListener('change', cargarEspacio);
  $('actualizarEspacio').addEventListener('click', () => { cargarEspacio(); cargarCuentas(); });

  // ---------------------------------------------------------------- cuentas
  // Desde 2026-12-16: sin lista por defecto. Solo la lupa: al escribir (2+ letras) se busca en el
  // servidor (admin_cuentas con p_buscar: nombre parcial o exacto, correo o teléfono) y salen TODAS
  // las coincidencias. Los KPIs se cargan aparte al entrar a la pestaña.
  const corta = (iso) => (iso ? new Date(iso).toLocaleDateString('es-VE', { timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', year: '2-digit' }) : 'nunca');

  function pintarCuentas(filas, texto = '') {
    const lista = $('listaCuentas');
    lista.replaceChildren();
    if (!filas.length) {
      lista.append(el('li', 'vacio', texto ? `No hay ninguna cuenta que coincida con «${texto}».` : 'Escribe un nombre para buscar.'));
      return;
    }
    filas.forEach((c) => {
      const li = el('li', 'pedido');
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', c.nombre || c.correo || 'Sin correo'));
      if (Number(c.recargas) > 0) cabeza.append(el('span', 'etiqueta etiqueta--completado', `${c.recargas} recarga${Number(c.recargas) === 1 ? '' : 's'}`));
      li.append(cabeza,
        el('span', '', `${c.correo || ''}${Number(c.gastado) > 0 ? ` · ${bs(c.gastado)} Bs` : ''} · ${Number(c.fichas) || 0} fichas`),
        el('span', '', `Creada ${corta(c.creado)} · última entrada ${corta(c.ultimo)}`));
      const acciones = el('div', 'acciones-cuenta');
      if (c.telefono) acciones.append(enlaceWhatsapp(c.telefono, `Hola${c.nombre ? ' ' + c.nombre.split(' ')[0] : ''}, te escribimos de Level Up.`));
      else acciones.append(el('span', 'sin-telefono', 'Sin WhatsApp'));
      if (Number(c.recargas) > 0 || Number(c.gastado) > 0) {
        const ver = el('button', 'btn-ver', 'Ver recargas');
        ver.type = 'button';
        ver.addEventListener('click', () => verRecargasCuenta(c.id, li, ver));
        acciones.append(ver);
      }
      li.append(acciones);
      lista.append(li);
    });
  }

  // Últimas 20 recargas de una cuenta (cualquier estado), debajo de su tarjeta
  async function verRecargasCuenta(id, li, boton) {
    const abierta = li.querySelector('.recargas-cuenta');
    if (abierta) { abierta.remove(); boton.textContent = 'Ver recargas'; return; }
    boton.disabled = true;
    const { data, error } = await cliente.from('recargas')
      .select('id_pedido,juego,cuenta,paquete,precio,referencia,estado,creado,usuario')
      .eq('usuario', id).order('creado', { ascending: false }).limit(20);
    boton.disabled = false;
    if (!error) await cargarCorreos(data);
    const sub = el('ul', 'pedidos recargas-cuenta');
    if (error) sub.append(el('li', 'vacio', 'No se pudieron cargar.'));
    else if (!data || !data.length) sub.append(el('li', 'vacio', 'Sin recargas con esta cuenta.'));
    else data.forEach((p) => sub.append(tarjetaPedido(p, false)));
    li.append(sub);
    boton.textContent = 'Ocultar recargas';
  }

  async function cargarCuentas() {
    // Solo los KPIs (p_limite 1: no trae lista). La lista sale de la búsqueda con la lupa.
    const { data, error } = await cliente.rpc('admin_cuentas', { p_limite: 1 });
    if (error || !data) {
      console.error(error);
      return;
    }
    const n = (x) => Number(x || 0).toLocaleString('es-VE');
    $('kpiCuentas').textContent = n(data.total);
    $('kpiCuentasSb').textContent = n(data.total);
    $('kpiNuevas').textContent = `${n(data.hoy)} · ${n(data.semana)}`;
    $('kpiRecargas').textContent = n(data.recargas);
    $('kpiFichas').textContent = n(data.fichas);
    $('notaRecargas').textContent = `Recargas entregadas desde que se guardan en Supabase; ${n(data.recargas_con_cuenta)} fueron con la sesión iniciada. ${n(data.con_telefono)} de ${n(data.total)} cuentas dejaron su WhatsApp.`;
  }
  let temporizadorBusqueda = null;
  $('buscarCuenta').addEventListener('input', () => {
    clearTimeout(temporizadorBusqueda);
    const texto = $('buscarCuenta').value.trim();
    if (texto.length < 2) {
      $('notaBuscarCuenta').hidden = false;
      $('listaCuentas').replaceChildren();
      return;
    }
    $('notaBuscarCuenta').hidden = true;
    $('listaCuentas').replaceChildren(el('li', 'vacio', 'Buscando…'));
    temporizadorBusqueda = setTimeout(async () => {
      const { data, error } = await cliente.rpc('admin_cuentas', { p_limite: 500, p_buscar: texto });
      if (error || !data) { $('listaCuentas').replaceChildren(el('li', 'vacio', 'No se pudo buscar. Intenta de nuevo.')); return; }
      pintarCuentas(Array.isArray(data.cuentas) ? data.cuentas : [], texto);
    }, 300);
  });

  // ---------------------------------------------------------------- bloqueados (IDs que nunca reciben la recarga)
  // configuracion "ids_bloqueados" (privada): lista de IDs de jugador. La tienda la lee cada ~30 s
  // (api/_lib/bloqueados.js): con uno de esos IDs el pago se marca "Usado" y NO se entrega nada.
  async function cargarBloqueados() {
    const { data, error } = await cliente.from('configuracion').select('valor').eq('clave', 'ids_bloqueados').maybeSingle();
    if (error) { console.error(error); $('mensajeBloqueados').textContent = '❌ No se pudo cargar la lista. Intenta de nuevo.'; return; }
    const valor = data && Array.isArray(data.valor) ? data.valor.map((v) => String(v)) : [];
    $('listaIdsBloqueados').value = valor.join('\n');
    $('mensajeBloqueados').textContent = valor.length ? `${valor.length} ID(s) bloqueado(s).` : '';
  }
  $('formBloqueados').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const crudos = $('listaIdsBloqueados').value.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean);
    const malos = crudos.filter((t) => !/^\d{5,15}$/.test(t));
    if (malos.length) {
      $('mensajeBloqueados').textContent = `❌ Estos no son IDs válidos (solo números de 5 a 15 dígitos): ${malos.join(', ')}`;
      return;
    }
    const ids = [...new Set(crudos)];
    const btn = $('btnGuardarBloqueados');
    btn.disabled = true;
    const { error } = await cliente.from('configuracion').upsert({ clave: 'ids_bloqueados', valor: ids, publico: false, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
    btn.disabled = false;
    if (error) { console.error(error); $('mensajeBloqueados').textContent = '❌ No se pudo guardar. Intenta de nuevo.'; return; }
    $('listaIdsBloqueados').value = ids.join('\n');
    $('mensajeBloqueados').textContent = ids.length ? `✅ Guardado: ${ids.length} ID(s) bloqueado(s). Se aplica en la tienda en ~30 s.` : '✅ Lista vacía guardada: no hay IDs bloqueados.';
  });
  $('btnBloqueadosRefrescar').addEventListener('click', () => cargarBloqueados().catch(() => {}));

  // ---------------------------------------------------------------- soporte (mini chat de la página)
  // Todo pasa por /api/ia-soporte con el token del administrador (la tabla no tiene políticas: el
  // navegador nunca escribe en soporte_mensajes). La lista y la conversación salen de supabase/soporte.sql.
  let soporteConversaciones = [];
  let soporteUsuario = null;
  let soporteFiltroActual = 'todos';

  async function pedirSoporte(cuerpo) {
    const { data: s } = await cliente.auth.getSession();
    const res = await fetch('/api/ia-soporte', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ((s && s.session && s.session.access_token) || '') },
      body: JSON.stringify({ soporte: true, ...cuerpo }),
    });
    const datos = await res.json();
    if (!res.ok || datos.status !== 'success') throw new Error(datos.respuesta || 'No se pudo conectar con el soporte.');
    return datos;
  }

  function contadorSoporte() {
    const sinLeer = soporteConversaciones.reduce((n, c) => n + (Number(c.no_leidos) || 0), 0);
    const esperando = soporteConversaciones.filter((c) => c.esperando_operador).length;
    $('contadorSoporte').hidden = !sinLeer;
    $('contadorSoporte').textContent = sinLeer ? String(sinLeer) : '';
    $('contadorChatsNoLeidos').textContent = String(sinLeer);
    $('contadorChatsTodos').textContent = String(soporteConversaciones.length);
    $('contadorChatsEsperando').textContent = String(esperando);
    $('contadorChatsLeidos').textContent = String(soporteConversaciones.filter((c) => !(Number(c.no_leidos) > 0)).length);
  }

  function pintarTextoSoporte(contenedor, valor) {
    const texto = String(valor ?? '');
    const negritas = /\*\*([^*\n]+)\*\*/g;
    const ponerTexto = (parte) => {
      const lineas = parte.split('\n');
      lineas.forEach((linea, indice) => {
        if (linea) contenedor.append(document.createTextNode(linea));
        if (indice < lineas.length - 1) contenedor.append(document.createElement('br'));
      });
    };
    let cursor = 0;
    for (const coincidencia of texto.matchAll(negritas)) {
      ponerTexto(texto.slice(cursor, coincidencia.index));
      contenedor.append(el('strong', '', coincidencia[1]));
      cursor = coincidencia.index + coincidencia[0].length;
    }
    ponerTexto(texto.slice(cursor));
  }

  function pintarSoporte() {
    const lista = $('listaSoporte');
    lista.replaceChildren();
    contadorSoporte();
    const visibles = soporteConversaciones.filter((c) => {
      if (soporteFiltroActual === 'no_leidos') return Number(c.no_leidos) > 0;
      if (soporteFiltroActual === 'esperando') return Boolean(c.esperando_operador);
      if (soporteFiltroActual === 'leidos') return !(Number(c.no_leidos) > 0);
      return true;
    });
    if (!visibles.length) {
      lista.append(el('li', 'soporte-filtro-vacio', soporteConversaciones.length
        ? 'No hay conversaciones en este filtro.'
        : 'Nadie ha escrito por el chat de soporte.'));
      return;
    }
    visibles.forEach((c) => {
      const sinLeer = Number(c.no_leidos) || 0;
      const li = el('li', `soporte-item${sinLeer ? ' soporte-item--no-leidos' : ''}${c.esperando_operador ? ' soporte-item--esperando' : ''}`);
      const cabeza = el('div', 'soporte-item-cabeza');
      cabeza.append(el('strong', '', c.nombre || 'Cliente'));
      const etiquetas = el('div', 'soporte-item-etiquetas');
      if (sinLeer) etiquetas.append(el('span', 'soporte-item-etiqueta soporte-item-etiqueta--nuevo', `${sinLeer} sin leer`));
      if (c.esperando_operador) etiquetas.append(el('span', 'soporte-item-etiqueta soporte-item-etiqueta--esperando', 'Esperando operador'));
      if (c.escalado) etiquetas.append(el('span', 'soporte-item-etiqueta soporte-item-etiqueta--esperando', 'IA silenciada'));
      cabeza.append(etiquetas);
      const total = Number(c.total) || 0;
      const pie = el('div', 'soporte-item-pie');
      pie.append(el('span', '', `${horaCorta(c.ultimo_creado)} · ${total} mensaje${total === 1 ? '' : 's'}`));
      const abrir = el('button', 'btn-ver', 'Abrir conversación');
      abrir.type = 'button';
      abrir.addEventListener('click', () => abrirSoporte(c).catch(() => {}));
      pie.append(abrir);
      const vista = el('p', 'soporte-item-preview');
      pintarTextoSoporte(vista, c.ultimo || 'Mensaje adjunto');
      li.append(cabeza, vista, pie);
      lista.append(li);
    });
  }

  document.querySelectorAll('[data-soporte-filtro]').forEach((boton) => {
    boton.addEventListener('click', () => {
      soporteFiltroActual = boton.dataset.soporteFiltro || 'todos';
      document.querySelectorAll('[data-soporte-filtro]').forEach((otro) => {
        otro.setAttribute('aria-pressed', String(otro === boton));
        otro.classList.toggle('activo', otro === boton);
      });
      pintarSoporte();
    });
  });

  async function cargarSoporte() {
    try {
      const datos = await pedirSoporte({ accion: 'admin_lista' });
      soporteConversaciones = Array.isArray(datos.conversaciones) ? datos.conversaciones : [];
      pintarSoporte();
    } catch (error) {
      console.error(error);
      $('listaSoporte').replaceChildren(el('li', 'vacio', 'No se pudieron cargar los chats de soporte.'));
    }
  }

  async function cargarSoporteConversacion(silencioso = false) {
    if (!soporteUsuario) return;
    try {
      const datos = await pedirSoporte({ accion: 'admin_conversacion', usuario: soporteUsuario });
      const lista = $('listaSoporteMensajes');
      const mantenerAbajo = !silencioso || lista.scrollHeight - lista.scrollTop - lista.clientHeight < 60;
      lista.replaceChildren();
      $('estadoSoporteConversacion').hidden = !datos.esperando_operador;
      $('estadoSoporteConversacion').textContent = datos.escalado ? 'IA silenciada · respondes tú' : 'Esperando operador';
      const reactivar = $('btnSoporteReactivar');
      if (reactivar) reactivar.hidden = !datos.escalado;
      (Array.isArray(datos.mensajes) ? datos.mensajes : []).forEach((m) => {
        const li = el('li', 'soporte-mensaje' + (m.autor === 'cliente' ? ' soporte-mensaje--cliente' : m.autor === 'admin' ? ' soporte-mensaje--admin' : ''));
        const metadatos = el('div', 'soporte-mensaje-cabeza');
        metadatos.append(
          el('strong', '', m.autor === 'cliente' ? 'Cliente' : m.autor === 'admin' ? 'Administrador' : 'IA'),
          el('small', '', horaCorta(m.creado)),
        );
        li.append(metadatos);
        const texto = el('p');
        pintarTextoSoporte(texto, m.texto);
        li.append(texto);
        if (m.imagen_url) {
          const imagen = document.createElement('img');
          imagen.className = 'soporte-mensaje-imagen';
          imagen.src = m.imagen_url;
          imagen.alt = 'Imagen adjunta por el cliente';
          imagen.loading = 'eager';
          imagen.referrerPolicy = 'no-referrer';
          imagen.tabIndex = 0;
          imagen.setAttribute('role', 'button');
          imagen.setAttribute('aria-label', 'Abrir imagen adjunta en tamaño grande');
          imagen.onerror = () => imagen.remove();
          const abrirImagen = () => window.LevelUpVisorImagen?.abrir(m.imagen_url, imagen.alt);
          imagen.addEventListener('click', abrirImagen);
          imagen.addEventListener('keydown', (evento) => {
            if (evento.key === 'Enter' || evento.key === ' ') {
              evento.preventDefault();
              abrirImagen();
            }
          });
          li.append(imagen);
        }
        lista.append(li);
      });
      if (mantenerAbajo) lista.scrollTop = lista.scrollHeight;
      if (!silencioso) cargarSoporte().catch(() => {});
    } catch (error) {
      if (!silencioso) $('mensajeSoporte').textContent = 'No se pudo cargar la conversación.';
    }
  }

  async function abrirSoporte(conversacion) {
    soporteUsuario = String(conversacion.usuario || '');
    $('tituloSoporteConversacion').textContent = 'Chat con ' + (conversacion.nombre || 'el cliente');
    $('tarjetaSoporteConversacion').hidden = false;
    $('seccion-soporte').classList.add('soporte-conversacion-abierta');
    $('mensajeSoporte').textContent = '';
    await cargarSoporteConversacion();
  }

  $('btnSoporteRefrescar').addEventListener('click', () => cargarSoporte().catch(() => {}));
  $('btnSoporteVolver').addEventListener('click', () => {
    soporteUsuario = null;
    $('tarjetaSoporteConversacion').hidden = true;
    $('seccion-soporte').classList.remove('soporte-conversacion-abierta');
  });
  $('formSoporteResponder').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!soporteUsuario) return;
    const texto = $('soporteRespuesta').value.trim();
    const mensaje = $('mensajeSoporte');
    if (!texto) { mensaje.textContent = 'Escribe la respuesta.'; return; }
    const boton = $('btnSoporteResponder');
    boton.disabled = true;
    try {
      await pedirSoporte({ accion: 'admin_responder', usuario: soporteUsuario, texto });
      $('soporteRespuesta').value = '';
      mensaje.textContent = '✅ Respuesta enviada: el cliente la ve en su chat.';
      await cargarSoporteConversacion(true);
      await cargarSoporte();
    } catch (error) {
      mensaje.textContent = error.message || 'No se pudo enviar la respuesta.';
    } finally {
      boton.disabled = false;
    }
  });
  // Devuelve el hilo a la IA (quita el silencio definitivo). Responder NO lo quita.
  $('btnSoporteReactivar').addEventListener('click', async () => {
    if (!soporteUsuario) return;
    if (!confirm('¿Reactivar la IA en este chat? Volverá a responder automáticamente al cliente.')) return;
    const boton = $('btnSoporteReactivar');
    boton.disabled = true;
    try {
      await pedirSoporte({ accion: 'admin_reactivar_ia', usuario: soporteUsuario });
      $('mensajeSoporte').textContent = '✅ IA reactivada en este chat.';
      await cargarSoporteConversacion(true);
      await cargarSoporte();
    } catch (error) {
      $('mensajeSoporte').textContent = error.message || 'No se pudo reactivar la IA.';
    } finally {
      boton.disabled = false;
    }
  });
  setInterval(() => {
    if (!cliente || document.visibilityState !== 'visible' || $('seccion-soporte').hidden) return;
    cargarSoporte().catch(() => {});
    if (soporteUsuario) cargarSoporteConversacion(true).catch(() => {});
  }, 15000);

  // ---------------------------------------------------------------- creadores (códigos de descuento)
  // Todo pasa por funciones de supabase/codigos.sql (admin_codigos, admin_codigo_guardar, admin_codigo_pagar,
  // admin_codigo_borrar, admin_tasa_guardar): la base revisa que seas administrador y que los datos sean válidos.
  let codigos = [];
  // Semana de cada creador (admin_inscripciones de supabase/creadores-inscripcion.sql) y los mínimos:
  // desde 2026-12-16 son 20 ventas Y 5 IDs distintos por semana; el que no cumple se elimina solo.
  let semanaPorCodigo = new Map();
  let minimoSemana = 20;
  let minimoIdsSemana = 5;
  let alertaConcentracion = 0.75;
  const usd = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // Errores que la base escribe para ti (código vacío, PIN corto, ya existe…); los demás, genéricos
  const ERRORES_PROPIOS = ['22023', '23505', '23503', 'P0002'];
  const textoError = (error, otro) => (error && ERRORES_PROPIOS.includes(error.code) ? error.message : otro);

  // "0414-1234567", "4141234567", "+58 414…" -> "+584141234567" (o null si no es un celular)
  function telefonoDe(texto) {
    let d = String(texto || '').replace(/\D/g, '');
    if (d.startsWith('58')) d = d.slice(2);
    if (d.startsWith('0')) d = d.slice(1);
    return /^4(12|14|16|22|24|26)\d{7}$/.test(d) ? '+58' + d : null;
  }

  const CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  // Bancos de Pago Móvil (igual que api/creadores.js)
  const BANCOS = {
    '0102': 'Venezuela', '0104': 'Venezolano de Crédito', '0105': 'Mercantil', '0108': 'Provincial', '0114': 'Bancaribe',
    '0115': 'Exterior', '0128': 'Caroní', '0134': 'Banesco', '0137': 'Sofitasa', '0138': 'Plaza', '0146': 'Bangente',
    '0151': 'BFC', '0156': '100% Banco', '0157': 'DelSur', '0163': 'Tesoro', '0166': 'Agrícola', '0168': 'Bancrecer',
    '0169': 'R4', '0171': 'Activo', '0172': 'Bancamiga', '0173': 'BID', '0174': 'Banplus', '0175': 'Digital de los Trabajadores',
    '0177': 'Banfanb', '0178': 'N58', '0191': 'BNC',
  };
  const telCorto = (t) => String(t || '').replace(/^\+58(\d{3})(\d{7})$/, '0$1-$2');
  // "💵 Bolívares · Pago Móvil 0134 Banesco · V-12345678 · 0414-1234567" (para ver y para pagar)
  function textoCobro(f) {
    const pm = `Pago Móvil ${f.pm_banco} ${BANCOS[f.pm_banco] || ''} · ${String(f.pm_cedula).replace(/^([VE])/, '$1-')} · ${telCorto(f.pm_telefono)}`;
    // Sin Pago Móvil (creadores de fuera de Venezuela): solo diamantes
    if (!f.pm_banco) return `💎 Diamantes · ID Free Fire ${f.id_jugador} (sin Pago Móvil)`;
    return f.preferencia === 'diamantes' ? `💎 Diamantes · ID Free Fire ${f.id_jugador} (o ${pm})` : `💵 Bolívares · ${pm}`;
  }
  function mensajeCreador(codigo, pin, correo) {
    return `¡Hola! Tu código de Level Up es *${codigo}*. Quien recargue con él paga 1,5 % menos y tú ganas el 1,5 % de cada recarga.`
      + (correo ? ` Mira tus ganancias en ${location.origin}/creadores.html tocando "Entrar con Google" con tu correo ${correo}.`
        : ` Para ver tus ganancias mándanos tu correo de Gmail y te damos acceso a ${location.origin}/creadores.html.`);
  }

  async function cargarCodigos() {
    const { data, error } = await cliente.rpc('admin_codigos');
    if (error || !data) {
      console.error(error);
      $('listaCodigos').replaceChildren(el('li', 'vacio', 'No se pudieron cargar los códigos. ¿Ya corriste supabase/codigos.sql?'));
      return;
    }
    $('kpiCodigos').textContent = `${data.activos} de ${data.total}`;
    $('kpiUsosCodigos').textContent = Number(data.usos || 0).toLocaleString('es-VE');
    $('kpiDebes').textContent = usd(data.pendiente_usd);
    $('kpiPagado').textContent = usd(data.pagado_usd);
    if (document.activeElement !== $('tasaCreadores')) $('tasaCreadores').value = data.tasa ? String(Number(data.tasa)) : '';
    $('notaCreadores').textContent = data.tasa
      ? `Tasa guardada: ${bs(data.tasa)} Bs por dólar. Cada venta con código le da al creador el 1,5 % en dólares con la tasa de ese día. Actualízala cuando cambie.`
      : '⚠️ Falta la tasa del dólar: sin ella, las ganancias nuevas de los creadores esperan en bolívares. Escríbela y dale a Guardar.';
    if (Number(data.por_convertir_bs) > 0 && data.tasa) $('notaCreadores').textContent += ` Hay ${bs(data.por_convertir_bs)} Bs por pasar a dólares: se pasan al guardar la tasa.`;
    codigos = Array.isArray(data.codigos) ? data.codigos : [];
    pintarCodigos();
  }

  function pintarCodigos() {
    const texto = $('buscarCodigo').value.trim().toLowerCase();
    const filtro = $('filtroCodigos').value;
    const lista = $('listaCodigos');
    lista.replaceChildren();
    const visibles = codigos.filter((c) => {
      const s = semanaPorCodigo.get(c.codigo);
      const extra = s ? `${s.whatsapp || ''} ${s.correo || ''}` : '';
      return (!texto || `${c.codigo} ${c.creador || ''} ${c.correo || ''} ${extra}`.toLowerCase().includes(texto))
        && (filtro !== 'debe' || Number(c.pendiente_usd) > 0)
        && (filtro !== 'activos' || c.activo) && (filtro !== 'inactivos' || !c.activo)
        && (filtro !== 'riesgo' || (estadoSemana(c, s) || {}).texto === 'En riesgo')
        && (filtro !== 'sospechosos' || Boolean(s && s.sospechoso))
        && (filtro !== 'inscritos' || (s && s.origen === 'inscripcion'));
    });
    if (!visibles.length) { lista.append(el('li', 'vacio', 'No hay códigos con ese filtro.')); return; }
    visibles.forEach((c) => lista.append(tarjetaCodigo(c)));
  }

  function boton(texto, clase, alHacerClic) {
    const b = el('button', clase, texto);
    b.type = 'button';
    b.addEventListener('click', () => alHacerClic(b));
    return b;
  }

  function tarjetaCodigo(c) {
    const li = el('li', 'pedido codigo' + (c.activo ? '' : ' codigo--inactivo'));
    const cabeza = el('div', 'pedido-cabeza');
    cabeza.append(el('strong', 'codigo-nombre', c.codigo),
      el('span', 'etiqueta ' + (c.activo ? 'etiqueta--completado' : 'etiqueta--reembolsado'), c.activo ? 'Activo' : 'Desactivado'));
    const semana = semanaPorCodigo.get(c.codigo);
    const estado = estadoSemana(c, semana);
    if (estado) cabeza.append(el('span', 'etiqueta ' + estado.clase, estado.texto));
    if (c.creador && semana && semana.sospechoso) {
      cabeza.append(el('span', 'etiqueta etiqueta--en_revision', `⚠️ Sospechoso: ${semana.top_ventas} de ${semana.ventas_semana} al ID ${semana.top_id}`));
    }
    const debe = Number(c.pendiente_usd) || 0;
    li.append(cabeza,
      el('span', '', c.creador ? `Creador: ${c.creador}` : `Promo de ${bs(c.descuento).replace(/,00$/, '')} % (sin creador)`),
      el('span', '', `${Number(c.usos).toLocaleString('es-VE')} ventas · ${bs(c.ventas_bs)} Bs movidos con su código`));
    if (c.creador && semana) {
      li.append(el('span', 'codigo-semana', `📈 Esta semana: ${semana.ventas_semana} de ${minimoSemana} ventas · 🆔 ${semana.ids_semana ?? 0} de ${minimoIdsSemana} IDs distintos · semana pasada: ${semana.ventas_pasada}`
        + ` · ${semana.origen === 'inscripcion' ? 'se inscribió solo' : 'lo creaste tú'}${semana.baja_fecha && !c.activo ? ' · fuera el ' + corta(semana.baja_fecha) : ''}`));
      if (semana.top_id && Number(semana.top_ventas) > 0) {
        li.append(el('span', semana.sospechoso ? 'motivo-fallo' : '', `ID que más usó el código: ${semana.top_id} (${semana.top_ventas} de ${semana.ventas_semana} ventas esta semana)${semana.sospechoso ? ' — revisa sus recargas: puede estar autorecargándose.' : ''}`));
      }
    }
    if (c.creador) {
      const plata = el('span', 'codigo-plata');
      plata.append(el('span', '', `Ganado ${usd(c.comision_usd)}`), el('strong', debe > 0 ? 'codigo-debe' : '', debe > 0 ? `Le debes ${usd(debe)}` : 'No le debes nada'));
      if (Number(c.pagado_usd) > 0) plata.append(el('span', '', `Pagado ${usd(c.pagado_usd)}${c.ultimo_pago ? ' (último ' + corta(c.ultimo_pago) + ')' : ''}`));
      li.append(plata);
      if (c.correo) li.append(el('span', 'codigo-acceso', `Entra a su panel con Google: ${c.correo}${c.correo_entro ? ' ✓ ya entró' : ' (todavía no ha entrado)'}`));
      if (c.perfil) {
        const pago = el('div', 'codigo-pago');
        pago.append(el('strong', '', textoCobro(c.perfil)), el('span', '', `${c.perfil.edad} años · WhatsApp ${telCorto(c.perfil.telefono)}`));
        li.append(pago);
      } else if (c.correo) li.append(el('span', 'sin-telefono', 'Todavía no llenó sus datos de pago (se le piden al entrar).'));
      else li.append(el('span', 'sin-telefono', 'No puede ver su panel: pídele su Gmail y ponlo en Editar.'));
    }

    const acciones = el('div', 'acciones-cuenta');
    const tel = (c.perfil && c.perfil.telefono) || telefonoDe(c.creador) || (semana && semana.whatsapp);
    if (tel) acciones.append(enlaceWhatsapp(tel, mensajeCreador(c.codigo, '', c.correo)));
    if (debe > 0) acciones.append(boton(`Ya le pagué ${usd(debe)}`, 'btn-ver btn-pagar', (b) => pagarCodigo(c, b)));
    if (Number(c.usos) > 0) acciones.append(boton('Ver ventas', 'btn-ver', (b) => verVentasCodigo(c.codigo, li, b)));
    if (Number(c.usos) > 0) acciones.append(boton('Ver usos e IDs', 'btn-ver', (b) => verUsosCodigo(c.codigo, li, b)));
    if (semana && semana.enlace) {
      const a = el('a', 'btn-ver', 'Ver perfil o video');
      a.href = semana.enlace; a.target = '_blank'; a.rel = 'noopener noreferrer';
      acciones.append(a);
    }
    acciones.append(boton('Editar', 'btn-ver', () => editarCodigo(c, li)));
    acciones.append(boton(c.activo ? 'Desactivar' : 'Activar', 'btn-ver', (b) => cambiarActivo(c, b)));
    if (Number(c.usos) === 0 && Number(c.comision_usd) === 0 && Number(c.pagado_usd) === 0) {
      acciones.append(boton('Eliminar', 'btn-ver btn-ver--peligro', (b) => borrarCodigo(c, b)));
    }
    li.append(acciones);
    return li;
  }

  async function guardarCodigo(c, cambios) {
    return cliente.rpc('admin_codigo_guardar', {
      p_codigo: c.codigo, p_creador: 'creador' in cambios ? cambios.creador : (c.creador || ''),
      p_pin: cambios.pin || null, p_descuento: c.descuento === null ? null : Number(c.descuento),
      p_activo: 'activo' in cambios ? cambios.activo : c.activo, p_nuevo: false,
      p_correo: 'correo' in cambios ? cambios.correo : (c.correo || ''),
    });
  }

  async function cambiarActivo(c, b) {
    if (c.activo && !confirm(`¿Desactivar ${c.codigo}?\n\nLos clientes ya no podrán usarlo. Lo que ganó el creador se queda guardado y puedes activarlo cuando quieras.`)) return;
    b.disabled = true;
    const { error } = await guardarCodigo(c, { activo: !c.activo });
    if (error) { alert(textoError(error, 'No se pudo cambiar. Intenta de nuevo.')); b.disabled = false; return; }
    cargarCodigos();
  }

  async function pagarCodigo(c, b) {
    const como = c.perfil ? `\n\nCómo cobra: ${textoCobro(c.perfil)}` : '';
    if (!confirm(`¿Ya le pagaste ${usd(c.pendiente_usd)} a ${c.creador} (${c.codigo})?${como}\n\nLo que le debes vuelve a $0.00 y el pago queda anotado. Lo que ya ganó y sus ventas no cambian.`)) return;
    b.disabled = true;
    const { data, error } = await cliente.rpc('admin_codigo_pagar', { p_codigo: c.codigo });
    if (error) { alert(textoError(error, 'No se pudo anotar el pago. Intenta de nuevo.')); b.disabled = false; return; }
    alert(`✅ Pago de ${usd(data)} anotado a ${c.codigo}.`);
    cargarCodigos();
  }

  async function borrarCodigo(c, b) {
    if (!confirm(`¿Eliminar ${c.codigo}? Nunca se ha usado, así que no se pierde nada.`)) return;
    b.disabled = true;
    const { error } = await cliente.rpc('admin_codigo_borrar', { p_codigo: c.codigo });
    if (error) { alert(textoError(error, 'No se pudo eliminar. Intenta de nuevo.')); b.disabled = false; return; }
    cargarCodigos();
  }

  // Formulario para cambiar el creador o el PIN, debajo de la tarjeta
  function editarCodigo(c, li) {
    const abierto = li.querySelector('.editar-codigo');
    if (abierto) { abierto.remove(); return; }
    const form = el('form', 'formulario editar-codigo');
    form.noValidate = true;
    const campoCreador = el('label', 'campo', c.creador ? 'Creador (nombre o WhatsApp)' : 'Creador (vacío = promo)');
    const inCreador = el('input'); inCreador.type = 'text'; inCreador.maxLength = 60; inCreador.value = c.creador || '';
    campoCreador.append(inCreador);
    const campoCorreo = el('label', 'campo', 'Correo de Google del creador (para entrar a su panel; vacío = sin acceso)');
    const inCorreo = el('input'); inCorreo.type = 'email'; inCorreo.maxLength = 120; inCorreo.autocomplete = 'off'; inCorreo.value = c.correo || '';
    inCorreo.placeholder = 'Ej. carlos@gmail.com';
    campoCorreo.append(inCorreo);
    campoCorreo.hidden = !c.creador;
    inCreador.addEventListener('input', () => { campoCorreo.hidden = !inCreador.value.trim(); });
    const campoPin = el('label', 'campo', c.tiene_pin ? 'PIN nuevo, solo para identificarlo (vacío = no cambiarlo)' : 'PIN, solo para identificarlo (opcional, 4 a 8 números)');
    const inPin = el('input'); inPin.type = 'text'; inPin.inputMode = 'numeric'; inPin.maxLength = 8; inPin.autocomplete = 'off';
    campoPin.append(inPin);
    const mensaje = el('p', 'mensaje-form'); mensaje.setAttribute('role', 'status');
    const guardar = el('button', 'btn btn--chico', 'Guardar cambios'); guardar.type = 'submit';
    form.append(campoCreador, campoCorreo, campoPin, guardar, mensaje);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const pin = inPin.value.trim();
      if (pin && !/^\d{4,8}$/.test(pin)) { mensaje.textContent = 'El PIN debe tener de 4 a 8 números.'; return; }
      if (!inCreador.value.trim() && c.descuento === null) { mensaje.textContent = 'Escribe el creador (un código sin creador necesita un % de promo).'; return; }
      const correo = inCreador.value.trim() ? inCorreo.value.trim().toLowerCase() : '';
      if (correo && !CORREO.test(correo)) { mensaje.textContent = 'Ese correo no es válido. Ejemplo: carlos@gmail.com'; return; }
      guardar.disabled = true;
      const { error } = await guardarCodigo(c, { creador: inCreador.value.trim(), pin, correo });
      guardar.disabled = false;
      if (error) { mensaje.textContent = textoError(error, 'No se pudo guardar. Intenta de nuevo.'); return; }
      const correoNuevo = correo && correo !== (c.correo || '');
      mensaje.textContent = correoNuevo ? `✅ Guardado. ${correo} ya puede entrar a su panel con Google.` : pin ? `✅ Guardado. Nuevo PIN: ${pin}` : '✅ Guardado.';
      const tel = telefonoDe(inCreador.value);
      const avisar = correoNuevo && tel;
      if (avisar) form.append(enlaceWhatsapp(tel, mensajeCreador(c.codigo, pin, correo)));
      setTimeout(cargarCodigos, avisar ? 8000 : 1200);
    });
    li.append(form);
    inCreador.focus();
  }

  // Últimas 20 ventas con este código (los pedidos guardan el código desde el 13/11/2026)
  async function verVentasCodigo(codigo, li, b) {
    const abierta = li.querySelector('.recargas-cuenta');
    if (abierta) { abierta.remove(); b.textContent = 'Ver ventas'; return; }
    b.disabled = true;
    const { data, error } = await cliente.from('recargas')
      .select('id_pedido,juego,cuenta,paquete,precio,referencia,estado,creado,usuario')
      .eq('codigo_descuento', codigo).order('creado', { ascending: false }).limit(20);
    b.disabled = false;
    if (!error) await cargarCorreos(data);
    const sub = el('ul', 'pedidos recargas-cuenta');
    if (error) sub.append(el('li', 'vacio', 'No se pudieron cargar.'));
    else if (!data || !data.length) sub.append(el('li', 'vacio', 'Sus ventas anteriores al 13/11/2026 están en la hoja (movimientos_descuentos).'));
    else data.forEach((p) => sub.append(tarjetaPedido(p, false)));
    li.append(sub);
    b.textContent = 'Ocultar ventas';
  }

  // Usos de un código con el detalle de IDs: últimas ventas (fecha/hora VE, juego, paquete, ID, monto)
  // y el ranking de IDs (cuántas veces usó el código cada uno, cuánto gastó y cuándo fue la última).
  async function verUsosCodigo(codigo, li, b) {
    const abierta = li.querySelector('.usos-codigo');
    if (abierta) { abierta.remove(); b.textContent = 'Ver usos e IDs'; return; }
    b.disabled = true;
    const { data, error } = await cliente.rpc('admin_codigo_usos', { p_codigo: codigo, p_limite: 30 });
    b.disabled = false;
    const sub = el('div', 'pedidos usos-codigo');
    if (error || !data) { sub.append(el('p', 'nota', 'No se pudieron cargar los usos.')); li.append(sub); return; }
    const ids = Array.isArray(data.ids) ? data.ids : [];
    if (ids.length) {
      const tabla = el('table', 'tabla-usos');
      tabla.append(el('caption', '', `IDs que usaron el código (${ids.length})`));
      const thead = el('tr'); ['ID / cuenta', 'Veces', 'Gastado', 'Última'].forEach((t) => thead.append(el('th', '', t)));
      tabla.append(thead);
      ids.forEach((i) => {
        const tr = el('tr');
        tr.append(el('td', '', String(i.cuenta)), el('td', '', String(i.ventas)),
          el('td', '', `${bs(i.gastado)} Bs`), el('td', '', corta(i.ultimo)));
        tabla.append(tr);
      });
      sub.append(tabla);
    }
    const usos = Array.isArray(data.usos) ? data.usos : [];
    if (!usos.length) sub.append(el('p', 'nota', 'Sin ventas contadas con este código.'));
    else {
      const lista = el('ul', 'pedidos');
      usos.forEach((u) => lista.append(el('li', 'pedido uso-codigo',
        el('span', '', `${u.fecha} · ${JUEGOS[u.juego] || u.juego || ''}${u.paquete ? ' · ' + u.paquete : ''}`),
        el('span', '', `ID: ${u.cuenta || 'sin ID'} · ${bs(u.precio)} Bs`))));
      sub.append(lista);
    }
    li.append(sub);
    b.textContent = 'Ocultar usos';
  }

  // Crear código
  $('nuevoTipo').addEventListener('change', () => {
    const promo = $('nuevoTipo').value === 'promo';
    $('campoCreador').hidden = promo;
    $('campoPin').hidden = promo;
    $('campoCorreo').hidden = promo;
    $('campoDescuento').hidden = !promo;
  });
  $('nuevoCodigo').addEventListener('input', () => {
    const limpio = $('nuevoCodigo').value.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (limpio !== $('nuevoCodigo').value) $('nuevoCodigo').value = limpio;
  });
  $('generarPin').addEventListener('click', () => {
    const n = new Uint32Array(1);
    crypto.getRandomValues(n);
    $('nuevoPin').value = String(1000 + (n[0] % 9000));
  });
  $('formCodigo').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const msg = $('mensajeCodigo');
    const promo = $('nuevoTipo').value === 'promo';
    const codigo = $('nuevoCodigo').value.trim().toUpperCase();
    const creador = promo ? '' : $('nuevoCreador').value.trim();
    const pin = promo ? '' : $('nuevoPin').value.trim();
    const correo = promo ? '' : $('nuevoCorreo').value.trim().toLowerCase();
    const descuento = promo ? Number($('nuevoDescuento').value) : null;
    msg.replaceChildren();
    if (!/^[A-Z0-9_-]{2,30}$/.test(codigo)) { msg.textContent = 'Escribe el código: de 2 a 30 letras o números, sin espacios.'; return; }
    if (!promo && !creador) { msg.textContent = 'Escribe el nombre o el WhatsApp del creador.'; return; }
    if (correo && !CORREO.test(correo)) { msg.textContent = 'Ese correo no es válido. Ejemplo: carlos@gmail.com'; return; }
    if (pin && !/^\d{4,8}$/.test(pin)) { msg.textContent = 'El PIN debe tener de 4 a 8 números.'; return; }
    if (promo && !(descuento > 0 && descuento < 100)) { msg.textContent = 'Escribe el % de descuento de la promo (por ejemplo 5).'; return; }
    $('btnCrearCodigo').disabled = true;
    const { error } = await cliente.rpc('admin_codigo_guardar', {
      p_codigo: codigo, p_creador: creador, p_pin: pin || null, p_descuento: descuento, p_activo: true, p_nuevo: true,
      p_correo: correo,
    });
    $('btnCrearCodigo').disabled = false;
    if (error) { msg.textContent = textoError(error, 'No se pudo crear. Intenta de nuevo.'); return; }
    msg.textContent = promo ? `✅ ${codigo} creado: ya funciona en todas las tiendas.`
      : `✅ ${codigo} creado${correo ? ` (entra a su panel con Google: ${correo})` : ' (sin correo: todavía no puede ver su panel)'}: ya funciona en todas las tiendas. Mándale sus datos al creador:`;
    const tel = telefonoDe(creador);
    if (tel) msg.append(' ', enlaceWhatsapp(tel, mensajeCreador(codigo, pin, correo)));
    else if (!promo) msg.append(el('span', 'texto-copiar', ' ' + mensajeCreador(codigo, pin, correo)));
    $('formCodigo').reset();
    $('nuevoTipo').dispatchEvent(new Event('change'));
    cargarCodigos();
  });

  $('formTasa').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const tasa = Number($('tasaCreadores').value);
    if (!(tasa > 0)) { $('notaCreadores').textContent = 'Escribe la tasa: cuántos bolívares vale un dólar.'; return; }
    const { error } = await cliente.rpc('admin_tasa_guardar', { p_tasa: tasa });
    if (error) { $('notaCreadores').textContent = textoError(error, 'No se pudo guardar la tasa. Intenta de nuevo.'); return; }
    $('tasaCreadores').blur();
    cargarCodigos();
  });
  $('buscarCodigo').addEventListener('input', pintarCodigos);
  $('filtroCodigos').addEventListener('change', pintarCodigos);

  // ---------------------------------------------------------------- inscripciones de creadores
  // supabase/creadores-inscripcion.sql: admin_inscripciones, admin_inscripcion_abrir/cerrar/minimo y
  // admin_limpieza_semanal. Cada lunes 12:15 a. m. pg_cron desactiva a TODO creador (inscrito o creado a mano;
  // las promos no) que no llegó al mínimo de la semana anterior; aquí se ve cómo va cada uno esta semana.

  async function cargarInscripciones() {
    const { data, error } = await cliente.rpc('admin_inscripciones');
    if (error || !data) {
      console.error(error);
      $('estadoInscripcion').textContent = '–';
      $('notaInscripcion').textContent = 'No se pudieron cargar las inscripciones ni las ventas de la semana. Toca otra pestaña y vuelve a Creadores.';
      return;
    }
    const cfg = data.config || {};
    const est = data.estado || {};
    minimoSemana = Number(data.minimo ?? est.minimo) || 20;
    minimoIdsSemana = Number(data.minimo_ids) || 5;
    alertaConcentracion = Number(data.alerta_concentracion) || 0.75;
    const abierta = est.abierta === true;
    $('estadoInscripcion').textContent = abierta ? `Abiertas · quedan ${est.quedan}` : 'Cerradas';
    $('estadoInscripcion').className = 'etiqueta ' + (abierta ? 'etiqueta--completado' : 'etiqueta--reembolsado');
    if (document.activeElement !== $('inscMinimo')) $('inscMinimo').value = String(minimoSemana);
    if (document.activeElement !== $('inscMinimoIds')) $('inscMinimoIds').value = String(minimoIdsSemana);
    const partes = [];
    if (Number(cfg.cupos) > 0) partes.push(`Última apertura: ${Number(cfg.usados) || 0} de ${cfg.cupos} cupos usados${cfg.abierta_desde ? ' (desde ' + fecha(cfg.abierta_desde) + ')' : ''}.`);
    partes.push(`Reglas: ${minimoSemana} ventas Y ${minimoIdsSemana} IDs distintos por semana (lunes a domingo). El que no cumple se ELIMINA solo cada lunes, aunque se le deba plata. La primera semana es de prueba. Si un ID concentra el ${Math.round(alertaConcentracion * 100)} % de las ventas, el código se marca ⚠️ Sospechoso.`);
    if (cfg.revisada) {
      const bajas = Array.isArray(cfg.bajas) ? cfg.bajas : [];
      partes.push(`Semana del ${cfg.revisada.split('-').reverse().join('/')} revisada: ${bajas.length ? bajas.length + ' eliminado(s) (' + bajas.map((b) => `${b.codigo}: ${b.ventas} ventas, ${b.ids} IDs`).join(', ') + ')' : 'nadie eliminado'}.`);
    }
    $('notaInscripcion').textContent = partes.join(' ');
    // Ventas de la semana de cada creador: se muestran DENTRO de su tarjeta en la lista de Códigos
    semanaPorCodigo = new Map((Array.isArray(data.creadores) ? data.creadores : []).map((c) => [c.codigo, c]));
    pintarCodigos();
  }

  // Estado de la semana de un creador: { texto, clase } para su etiqueta (o null si no aplica).
  // Desde 2026-12-16 cumple solo con las ventas Y los IDs distintos; si no, "En riesgo" (se elimina el lunes).
  function estadoSemana(c, s) {
    if (!s || !c.creador) return null;
    if (!c.activo) return s.baja === 'ventas_semana' ? { texto: 'Fuera por reglas', clase: 'etiqueta--reembolsado' } : null;
    if (s.primera_semana) return { texto: 'Semana de prueba', clase: 'etiqueta--pendiente' };
    const cumpleVentas = Number(s.ventas_semana) >= minimoSemana;
    const cumpleIds = Number(s.ids_semana ?? 0) >= minimoIdsSemana;
    return cumpleVentas && cumpleIds ? { texto: 'Cumple la semana', clase: 'etiqueta--completado' } : { texto: 'En riesgo', clase: 'etiqueta--en_revision' };
  }

  async function accionInscripcion(rpc, args, boton, listo) {
    const msg = $('mensajeInscripcion');
    boton.disabled = true;
    const { data, error } = await cliente.rpc(rpc, args);
    boton.disabled = false;
    if (error) { msg.textContent = textoError(error, 'No se pudo. Intenta de nuevo.'); return; }
    msg.textContent = listo(data || {});
    cargarInscripciones();
    cargarCodigos();
  }

  $('formInscripcion').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const cupos = Number($('inscCupos').value);
    const minimo = Number($('inscMinimo').value) || 10;
    if (!(Number.isInteger(cupos) && cupos >= 1)) { $('mensajeInscripcion').textContent = 'Escribe cuántas cuentas se pueden crear (ej. 20).'; $('inscCupos').focus(); return; }
    if (!confirm(`¿Abrir inscripciones para ${cupos} ${cupos === 1 ? 'cuenta' : 'cuentas'}?\n\nCada inscrito necesita ${minimo} ventas por semana. Al llenarse los ${cupos} cupos se cierran solas.`)) return;
    accionInscripcion('admin_inscripcion_abrir', { p_cupos: cupos, p_minimo: minimo }, $('btnAbrirInscripcion'),
      (d) => `✅ Abiertas: quedan ${d.quedan} cupos. Comparte ${location.origin}/creadores.html`);
    $('inscCupos').value = '';
  });
  $('btnCerrarInscripcion').addEventListener('click', (ev) => {
    if (!confirm('¿Cerrar las inscripciones ahora?\n\nLos que ya se inscribieron siguen con su código.')) return;
    accionInscripcion('admin_inscripcion_cerrar', {}, ev.currentTarget, () => '🔒 Inscripciones cerradas.');
  });
  $('btnGuardarMinimo').addEventListener('click', (ev) => {
    const minimo = Number($('inscMinimo').value);
    if (!(Number.isInteger(minimo) && minimo >= 1)) { $('mensajeInscripcion').textContent = 'Escribe el mínimo de ventas por semana.'; return; }
    accionInscripcion('admin_inscripcion_minimo', { p_minimo: minimo }, ev.currentTarget, (d) => `✅ Mínimo guardado: ${d.minimo} ventas por semana.`);
  });
  $('btnGuardarMinimoIds').addEventListener('click', (ev) => {
    const minimoIds = Number($('inscMinimoIds').value);
    if (!(Number.isInteger(minimoIds) && minimoIds >= 1)) { $('mensajeInscripcion').textContent = 'Escribe el mínimo de IDs distintos por semana.'; return; }
    accionInscripcion('admin_inscripcion_minimo_ids', { p_minimo_ids: minimoIds }, ev.currentTarget, () => `✅ Mínimo guardado: ${minimoIds} IDs distintos por semana.`);
  });
  $('btnRevisarSemana').addEventListener('click', (ev) => {
    if (!confirm(`¿Revisar la semana pasada ahora?\n\nSe ELIMINAN (con su saldo pendiente) los creadores con menos de ${minimoSemana} ventas o menos de ${minimoIdsSemana} IDs distintos de lunes a domingo (la semana de prueba no cuenta). Queda un registro en la base. Se hace sola cada lunes a las 12:15 a. m.; si ya se hizo, no cambia nada.`)) return;
    accionInscripcion('admin_limpieza_semanal', {}, ev.currentTarget, (d) => (d.hecho
      ? `✅ Semana revisada: ${(d.bajas || []).length} eliminado(s)${(d.bajas || []).length ? ' (' + d.bajas.map((b) => `${b.codigo}: ${b.ventas} ventas, ${b.ids} IDs`).join(', ') + ')' : ''}.`
      : `Esa semana ya se había revisado (${String(d.semana || '').split('-').reverse().join('/')}).`));
  });
  // "🗑️ Borrar los dados de baja": elimina los códigos desactivados por NO cumplir las reglas (baja
  // 'ventas_semana', la limpieza semanal) CON SU SALDO PENDIENTE (el dueño decide no pagarles: el confirm
  // lo dice código por código y con el total). Dos pasos: primero la función solo CUENTA lo que haría
  // (p_ejecutar false), el panel pide confirmar y recién entonces borra (p_ejecutar true). Los desactivados
  // a mano (baja 'admin'), auth.users y las recargas no se tocan: la base los deja fuera.
  $('btnBorrarBajas').addEventListener('click', async (ev) => {
    const msg = $('mensajeInscripcion');
    const boton = ev.currentTarget;
    boton.disabled = true;
    let saldos = [];
    try {
      const { data: previa, error: e1 } = await cliente.rpc('admin_creadores_borrar_bajas', { p_ejecutar: false });
      if (e1 || !previa) { msg.textContent = textoError(e1, 'No se pudo revisar. Intenta de nuevo.'); return; }
      const borrados = Array.isArray(previa.borrados) ? previa.borrados : [];
      saldos = Array.isArray(previa.saldos) ? previa.saldos : [];
      const total = Number(previa.total_usd) || 0;
      if (!borrados.length) { msg.textContent = 'No hay nadie desactivado por ventas: no hay nada que borrar.'; return; }
      const lista = borrados.length > 10 ? borrados.slice(0, 10).join(', ') + ` … y ${borrados.length - 10} más` : borrados.join(', ');
      const aviso = `¿BORRAR ${borrados.length} código(s) de creador?\n\nSe van: ${lista}\n\nSon los desactivados por no llegar al mínimo de ventas. Pierden su código y sus datos de inscripción (pueden volver a inscribirse si abres cupos). Su historial de ventas y lo ya pagado a los demás no se toca.`
        + (saldos.length ? `\n\n⚠️ SE BORRA TAMBIÉN SU SALDO PENDIENTE: $${total} en total (${saldos.map((o) => `${o.codigo} $${o.pendiente}`).join(', ')}). Ese dinero ya NO se les pagará.` : '');
      if (!confirm(aviso)) return;
      const { data, error } = await cliente.rpc('admin_creadores_borrar_bajas', { p_ejecutar: true });
      if (error) { msg.textContent = textoError(error, 'No se pudo borrar. Intenta de nuevo.'); return; }
      msg.textContent = `🗑️ Borrados ${(data.borrados || []).length} código(s)${Number(data.perfiles) ? ` y ${data.perfiles} perfil(es) de datos personales` : ''}${Number(data.pagos) ? `, y con ellos el registro de ${data.pagos} pago(s) ya hecho(s) a esos códigos` : ''}.`
        + (saldos.length ? ` Se dejó de deber $${Number(data.total_usd) || 0} (su saldo pendiente se fue con el código).` : '');
    } finally {
      boton.disabled = false;
      cargarInscripciones();
      cargarCodigos();
    }
  });

  // ---------------------------------------------------------------- precios (supabase/precios.sql)
  // Precio de un paquete: el manual o costo de Central One × cantidad × dólar × (1 + ganancia %). La base
  // calcula (precios_de) y valida; aquí solo se muestra y se edita. "Traer productos" va por Vercel porque
  // necesita la llave de Central One (api/_lib/precios.js).
  let preciosDatos = null;
  const usd4 = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const hace = (iso) => {
    if (!iso) return 'nunca';
    const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
    return min < 1 ? 'hace un momento' : min < 60 ? `hace ${min} min` : min < 1440 ? `hace ${Math.round(min / 60)} h` : `hace ${Math.round(min / 1440)} días`;
  };

  async function cargarPrecios() {
    const juego = $('juegoPrecios').value;
    // Las tiendas manuales no usan Central One: solo paquetes con precio a mano
    $('filaTraerProductos').hidden = MANUALES.has(juego);
    const { data, error } = await cliente.rpc('admin_precios', { p_juego: juego });
    if (error || !data) {
      console.error(error);
      $('listaPrecios').replaceChildren(el('li', 'vacio', 'No se pudieron cargar. ¿Ya corriste supabase/precios.sql?'));
      return;
    }
    preciosDatos = data;
    if (document.activeElement !== $('costoPartida')) $('costoPartida').value = data.costo_partida || '';
    if (document.activeElement !== $('bsPorFicha')) $('bsPorFicha').value = data.bs_por_ficha ? String(Number(data.bs_por_ficha)) : '';
    pintarDiferencias(data.diferencias || []);
    pintarCambios(data.cambios || []);
    if (document.activeElement !== $('tasaPrecios')) $('tasaPrecios').value = data.tasa ? String(Number(data.tasa)) : '';
    if (document.activeElement !== $('gananciaPrecios')) $('gananciaPrecios').value = data.ganancia !== null ? String(Number(data.ganancia)) : '';
    const falta = [!data.tasa && 'el dólar', data.ganancia === null && 'la ganancia'].filter(Boolean);
    $('notaPrecios').textContent = falta.length
      ? `⚠️ Falta ${falta.join(' y ')}: sin eso, los paquetes sin precio a mano no tienen precio.`
      : `Dólar ${bs(data.tasa)} Bs · ganancia ${Number(data.ganancia).toLocaleString('es-VE')} %. Todo paquete sin precio a mano = costo de Central One × ${bs(data.tasa)} × ${(1 + Number(data.ganancia) / 100).toLocaleString('es-VE', { maximumFractionDigits: 4 })}.`;
    const vistos = (data.paquetes || []).map((p) => p.visto).filter(Boolean).sort();
    $('estadoCatalogo').textContent = vistos.length ? `Costos de Central One leídos ${hace(vistos[vistos.length - 1])}.` : '';
    pintarPrecios();
    pintarSecciones(data.secciones || []);
    pintarEsperas(data.esperas || []);
  }

  // Secciones del juego con su % (vacío = el general). admin_seccion_guardar de supabase/secciones.sql
  function pintarSecciones(secciones) {
    $('tarjetaSecciones').hidden = !secciones.length;
    const lista = $('listaSecciones');
    lista.replaceChildren();
    const general = preciosDatos && preciosDatos.ganancia !== null ? Number(preciosDatos.ganancia) : null;
    secciones.forEach((s) => {
      const li = el('li', 'pedido');
      const form = el('form', 'formulario');
      form.noValidate = true;
      const inTitulo = el('input'); inTitulo.type = 'text'; inTitulo.maxLength = 40; inTitulo.value = s.titulo;
      const inPct = el('input'); inPct.type = 'number'; inPct.inputMode = 'decimal'; inPct.min = '0'; inPct.max = '300'; inPct.step = '0.1';
      inPct.value = s.ganancia !== null ? String(Number(s.ganancia)) : '';
      inPct.placeholder = general !== null ? `Vacío = general (${general} %)` : 'Vacío = general';
      const etiqueta = (texto, input) => { const l = el('label', 'campo', texto); l.append(input); return l; };
      const filas = el('div', 'dos-campos');
      filas.append(etiqueta('Nombre en la tienda', inTitulo), etiqueta('Ganancia de esta sección (%)', inPct));
      const msg = el('p', 'mensaje-form'); msg.setAttribute('role', 'status');
      const guardarB = el('button', 'btn btn--chico', 'Guardar'); guardarB.type = 'submit';
      const usados = ((preciosDatos && preciosDatos.paquetes) || []).filter((p) => p.seccion === s.clave).length;
      form.append(el('strong', '', `${s.titulo} · ${usados} paquete${usados === 1 ? '' : 's'} · ganancia ${s.ganancia !== null ? `${Number(s.ganancia)} %` : `general (${general ?? '—'} %)`}`), filas, guardarB, msg);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const pct = inPct.value.trim();
        if (pct !== '' && !(Number(pct) >= 0 && Number(pct) <= 300)) { msg.textContent = 'El % va de 0 a 300 (o vacío para usar el general).'; return; }
        guardarB.disabled = true;
        const { error } = await cliente.rpc('admin_seccion_guardar', { p_juego: $('juegoPrecios').value, p_clave: s.clave, p_titulo: inTitulo.value.trim(), p_ganancia: pct === '' ? null : Number(pct) });
        guardarB.disabled = false;
        if (error) { msg.textContent = textoError(error, 'No se pudo guardar.'); return; }
        cargarPrecios();
      });
      li.append(form);
      lista.append(li);
    });
  }

  // Pedidos que esperan stock: devolver el dinero (se anota) o cambiarlos por otro paquete (Vercel lo entrega)
  const ESTADO_ESPERA = { esperando: ['Esperando stock', 'etiqueta--en_proceso'], entregando: ['Entregando…', 'etiqueta--en_proceso'], revisar: ['Verificar en Central One', 'etiqueta--problema'], entregado: ['Entregado solo', 'etiqueta--completado'],
    vencido: ['24 h sin stock', 'etiqueta--problema'], reembolsado: ['Dinero devuelto', 'etiqueta--reembolsado'], cambiado: ['Cambiado', 'etiqueta--completado'] };
  function pintarEsperas(esperas) {
    $('tarjetaEsperas').hidden = !esperas.length;
    const pendientes = esperas.filter((e) => ['esperando', 'entregando', 'revisar', 'vencido'].includes(e.estado)).length;
    $('contadorEsperas').textContent = pendientes || '';
    $('contadorEsperas').hidden = !pendientes;
    const lista = $('listaEsperas');
    lista.replaceChildren();
    esperas.forEach((e) => {
      const [texto, clase] = ESTADO_ESPERA[e.estado] || [e.estado, ''];
      const { li, cuerpo } = filaCompacta({ clave: 'espera:' + e.id_pedido, hora: horaCorta(e.creado), titulo: `${e.paquete} → ID ${e.id_jugador}`,
        monto: e.monto ? `${bs(e.monto)} Bs` : '', etiqueta: texto, claseEtiqueta: clase, abrir: ['revisar', 'vencido'].includes(e.estado) });
      cuerpo.append(el('span', '', `Pedido ${e.id_pedido} · ref. ${e.referencias || '—'} · pagó ${fecha(e.creado)} · vence ${fecha(e.vence)}`));
      if (e.nota) cuerpo.append(el('span', 'precio-detalle', e.nota));
      if (['esperando', 'revisar', 'vencido'].includes(e.estado)) {
        const acciones = el('div', 'acciones-cuenta');
        const sel = el('select');
        sel.setAttribute('aria-label', 'Paquete para cambiar');
        ((preciosDatos && preciosDatos.paquetes) || []).filter((p) => p.activo && p.producto && p.seccion !== 'evo').forEach((p) => {
          const o = el('option', '', `${p.paquete}${p.precio ? ` (${bs(p.precio)} Bs)` : ''}`); o.value = p.paquete; sel.append(o);
        });
        acciones.append(
          boton('💸 Ya devolví el dinero', 'btn-ver', async (b) => {
            const verificarPrimero = e.estado === 'revisar' ? ' Verifica primero en Central One que no exista una orden activa.' : '';
            if (!confirm(`¿Ya le devolviste ${e.monto ? bs(e.monto) + ' Bs' : 'el dinero'} por Pago Móvil al cliente del pedido ${e.id_pedido}?${verificarPrimero}`)) return;
            b.disabled = true;
            const { error } = await cliente.rpc('admin_espera_reembolsar', { p_id: e.id_pedido, p_nota: null });
            if (error) { b.disabled = false; alert(textoError(error, 'No se pudo anotar.')); return; }
            cargarPrecios();
          }),
          sel,
          boton('🔁 Cambiar por este', 'btn-ver', async (b) => {
            const verificarPrimero = e.estado === 'revisar' ? ' Verifica primero en Central One que la orden anterior no se haya creado ni siga activa.' : '';
            if (!sel.value || !confirm(`¿Entregar ${sel.value} al ID ${e.id_jugador} en lugar de ${e.paquete}?${verificarPrimero}`)) return;
            b.disabled = true;
            b.textContent = 'Entregando…';
            try {
              const { data: s } = await cliente.auth.getSession();
              const res = await fetch('/api/juego?accion=espera_cambiar', {
                method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ((s && s.session && s.session.access_token) || '') },
                body: JSON.stringify({ idPedido: e.id_pedido, paquete: sel.value }),
              });
              const r = await res.json();
              alert(r.message || (r.status === 'success' ? 'Listo.' : 'No se pudo.'));
            } catch (err) { alert('Sin conexión. Intenta de nuevo.'); }
            cargarPrecios();
          }),
        );
        cuerpo.append(acciones);
      }
      lista.append(li);
    });
  }

  function pintarPrecios() {
    const d = preciosDatos;
    const lista = $('listaPrecios');
    lista.replaceChildren();
    const paquetes = d.paquetes || [];
    if (!paquetes.length) lista.append(el('li', 'vacio', 'Este juego todavía no tiene paquetes. Trae los productos de Central One y agrégalos.'));
    paquetes.forEach((p, i) => lista.append(tarjetaPrecio(p, i, paquetes.length)));

    const sinUsar = $('listaSinUsar');
    sinUsar.replaceChildren();
    if (!(d.sin_usar || []).length) sinUsar.append(el('li', 'vacio', 'Nada pendiente. Toca "Traer productos" para ver lo nuevo de Central One.'));
    (d.sin_usar || []).forEach((c) => {
      const li = el('li', 'pedido');
      const fila = el('div', 'borrar-fila');
      const texto = el('div');
      texto.append(el('strong', '', c.nombre || c.producto),
        el('span', 'precio-detalle', `${c.region || ''} · costo ${usd4(c.costo_usd)}${d.tasa ? ` (${bs(c.costo_usd * d.tasa)} Bs)` : ''}${c.en_stock ? '' : ' · sin stock'}`));
      fila.append(texto, boton('Agregar', 'btn-ver', (b) => agregarProducto(c, b)));
      li.append(fila);
      sinUsar.append(li);
    });
  }

  function tarjetaPrecio(p, i, total) {
    const d = preciosDatos;
    const li = el('li', 'pedido' + (p.activo ? '' : ' codigo--inactivo'));
    const cabeza = el('div', 'pedido-cabeza');
    const etiquetas = el('span', 'etiquetas');
    etiquetas.append(el('span', 'etiqueta ' + (p.precio_manual !== null ? 'etiqueta--pendiente' : 'etiqueta--completado'), p.precio_manual !== null ? 'A mano' : 'Automático'));
    if (!p.en_stock) etiquetas.append(el('span', 'etiqueta etiqueta--problema', 'Sin stock'));
    if (!p.activo) etiquetas.append(el('span', 'etiqueta etiqueta--reembolsado', 'Oculto'));
    if (p.pausado) etiquetas.append(el('span', 'etiqueta etiqueta--problema', '⏸️ Pausado (Agotado)'));
    if (p.stock !== null && p.stock !== undefined) etiquetas.append(el('span', 'etiqueta ' + (p.stock - 2 - (p.apartados || 0) > 0 ? 'etiqueta--en_proceso' : 'etiqueta--problema'), `Quedan ${p.stock}${p.apartados ? ` · ${p.apartados} apartado${p.apartados === 1 ? '' : 's'}` : ''}`));
    cabeza.append(el('strong', '', p.paquete + (p.cantidad > 1 ? ` (×${p.cantidad})` : '')), etiquetas);
    li.append(cabeza);
    const sec = ((d.secciones || []).find((s) => s.clave === p.seccion));
    if (sec) li.append(el('span', 'precio-detalle', `Sección: ${sec.titulo} · ganancia ${p.ganancia !== null ? `${Number(p.ganancia)} %` : '—'}${sec.ganancia === null ? ' (la general)' : ''}`));
    li.append(el('span', 'precio-final', p.precio !== null ? `${bs(p.precio)} Bs` : 'Sin precio (falta dólar, ganancia o costo)'));
    if (p.costo_usd !== null && d.tasa) {
      const costoBs = Number(p.costo_usd) * p.cantidad * Number(d.tasa);
      const linea = el('span', 'precio-detalle', `Te cuesta ${usd4(p.costo_usd)}${p.cantidad > 1 ? ` ×${p.cantidad}` : ''} = ${bs(costoBs)} Bs`);
      if (p.precio !== null) {
        const gana = Number(p.precio) - costoBs;
        linea.append(document.createTextNode(' · '),
          el('strong', gana < 0 ? 'pierdes' : 'ganas', gana < 0 ? `¡pierdes ${bs(-gana)} Bs!` : `ganas ${bs(gana)} Bs (${Math.round((gana / costoBs) * 1000) / 10} %)`));
      }
      li.append(linea);
      if (p.precio_manual !== null && p.precio_calculado !== null) li.append(el('span', 'precio-detalle', `Automático sería ${bs(p.precio_calculado)} Bs.`));
    } else if (p.producto) li.append(el('span', 'precio-detalle', 'Sin costo de Central One todavía: toca "Traer productos".'));
    else li.append(el('span', 'precio-detalle', 'Lo entregas tú (sin Central One).'));
    li.append(el('span', 'precio-detalle precio-fichas', p.fichas_manual !== null
      ? (p.fichas_manual === 0 ? '🎟️ No da fichas (a mano)' : `🎟️ Da ${p.fichas_manual} ficha${p.fichas_manual === 1 ? '' : 's'} (a mano)`)
      : p.fichas ? `🎟️ Da ${p.fichas} ficha${p.fichas === 1 ? '' : 's'} (según el precio)` : '🎟️ Sin fichas (sin precio)'));

    const acciones = el('div', 'acciones-cuenta');
    const subir = boton('↑', 'btn-ver btn-mini', (b) => moverPrecio(p.id, -1, b)); subir.disabled = i === 0; subir.setAttribute('aria-label', 'Subir');
    const bajar = boton('↓', 'btn-ver btn-mini', (b) => moverPrecio(p.id, 1, b)); bajar.disabled = i === total - 1; bajar.setAttribute('aria-label', 'Bajar');
    acciones.append(subir, bajar,
      boton('Editar', 'btn-ver', () => editarPrecio(p, li)),
      boton(p.activo ? 'Ocultar' : 'Mostrar', 'btn-ver', (b) => guardarPrecio(p, { activo: !p.activo }, b)),
      // Pausar: se sigue viendo pero dice "Agotado" y no se puede comprar (supabase/pausar.sql). Solo Free Fire lo muestra así.
      ...($('juegoPrecios').value === 'freefire' || p.pausado ? [boton(p.pausado ? '▶️ Volver a vender' : '⏸️ Pausar (Agotado)', 'btn-ver', async (b) => {
        b.disabled = true;
        const { error } = await cliente.rpc('admin_precio_pausar', { p_id: p.id, p_pausado: !p.pausado });
        if (error) { b.disabled = false; alert(textoError(error, 'No se pudo. Intenta de nuevo.')); return; }
        cargarPrecios();
      })] : []),
      boton('Quitar', 'btn-ver btn-ver--peligro', (b) => quitarPrecio(p, b)));
    li.append(acciones);
    return li;
  }

  async function guardarPrecio(p, cambios, b) {
    if (b) b.disabled = true;
    const v = Object.assign({ paquete: p.paquete, cantidad: p.cantidad, precio_manual: p.precio_manual, activo: p.activo }, cambios);
    const { error } = await cliente.rpc('admin_precio_guardar', {
      p_id: p.id, p_juego: $('juegoPrecios').value, p_paquete: v.paquete, p_producto: p.producto || '',
      p_cantidad: Number(v.cantidad), p_precio_manual: v.precio_manual === null || v.precio_manual === '' ? null : Number(v.precio_manual),
      p_activo: v.activo, p_orden: null, p_seccion: v.seccion || null,
    });
    if (error) { if (b) b.disabled = false; return textoError(error, 'No se pudo guardar. Intenta de nuevo.'); }
    cargarPrecios();
    return '';
  }

  function editarPrecio(p, li) {
    const abierto = li.querySelector('.editar-codigo');
    if (abierto) { abierto.remove(); return; }
    const form = el('form', 'formulario editar-codigo');
    form.noValidate = true;
    const campo = (texto, input) => { const l = el('label', 'campo', texto); l.append(input); return l; };
    const inNombre = el('input'); inNombre.type = 'text'; inNombre.maxLength = 80; inNombre.value = p.paquete;
    const inPrecio = el('input'); inPrecio.type = 'number'; inPrecio.inputMode = 'decimal'; inPrecio.min = '0'; inPrecio.step = '0.01';
    inPrecio.value = p.precio_manual !== null ? String(Number(p.precio_manual)) : '';
    inPrecio.placeholder = p.producto ? 'Vacío = automático' : 'Precio en Bs';
    const inCantidad = el('input'); inCantidad.type = 'number'; inCantidad.min = '1'; inCantidad.max = '10'; inCantidad.value = String(p.cantidad);
    const inFichas = el('input'); inFichas.type = 'number'; inFichas.inputMode = 'numeric'; inFichas.min = '0'; inFichas.max = '1000'; inFichas.step = '1';
    inFichas.value = p.fichas_manual !== null ? String(p.fichas_manual) : '';
    inFichas.placeholder = p.fichas ? `Vacío = ${p.fichas} según el precio` : 'Vacío = según el precio';
    const mensaje = el('p', 'mensaje-form'); mensaje.setAttribute('role', 'status');
    const guardar = el('button', 'btn btn--chico', 'Guardar'); guardar.type = 'submit';
    const filas = el('div', 'dos-campos');
    filas.append(campo('Nombre que ve el cliente', inNombre), campo(p.producto ? 'Precio a mano (Bs) · vacío = automático' : 'Precio (Bs)', inPrecio));
    form.append(filas);
    if (p.producto) form.append(campo('Cantidad (cuántos de ese producto se compran)', inCantidad));
    const secciones = (preciosDatos && preciosDatos.secciones) || [];
    const inSeccion = el('select');
    secciones.forEach((s) => { const o = el('option', '', s.titulo); o.value = s.clave; if (s.clave === p.seccion) o.selected = true; inSeccion.append(o); });
    if (secciones.length) form.append(campo('Sección de la tienda (y su % de ganancia)', inSeccion));
    form.append(campo('Fichas del minijuego que da (vacío = según el precio · 0 = no da)', inFichas));
    form.append(guardar, mensaje);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const precio = inPrecio.value.trim();
      if (precio && !(Number(precio) > 0)) { mensaje.textContent = 'El precio tiene que ser mayor que 0.'; return; }
      const fichas = inFichas.value.trim();
      if (fichas !== '' && !(Number.isInteger(Number(fichas)) && Number(fichas) >= 0 && Number(fichas) <= 1000)) { mensaje.textContent = 'Las fichas van de 0 a 1000 (o vacío).'; return; }
      guardar.disabled = true;
      const nuevasFichas = fichas === '' ? null : Number(fichas);
      if (nuevasFichas !== p.fichas_manual) {
        const { error: e } = await cliente.rpc('admin_precio_fichas', { p_id: p.id, p_fichas: nuevasFichas });
        if (e) { guardar.disabled = false; mensaje.textContent = textoError(e, 'No se pudieron guardar las fichas.'); return; }
      }
      const fallo = await guardarPrecio(p, { paquete: inNombre.value.trim(), precio_manual: precio === '' ? null : precio, cantidad: inCantidad.value, seccion: secciones.length ? inSeccion.value : null });
      guardar.disabled = false;
      if (fallo) mensaje.textContent = fallo;
    });
    li.append(form);
    inPrecio.focus();
  }

  async function moverPrecio(id, paso, b) {
    b.disabled = true;
    const { error } = await cliente.rpc('admin_precio_mover', { p_id: id, p_paso: paso });
    if (error) console.error(error);
    cargarPrecios();
  }

  async function quitarPrecio(p, b) {
    if (!confirm(`¿Quitar "${p.paquete}" de la lista de ${$('juegoPrecios').selectedOptions[0].textContent}?\n\nSi solo quieres que no se venda un tiempo, mejor usa "Ocultar".`)) return;
    b.disabled = true;
    const { error } = await cliente.rpc('admin_precio_borrar', { p_id: p.id });
    if (error) { alert(textoError(error, 'No se pudo quitar.')); b.disabled = false; return; }
    cargarPrecios();
  }

  async function agregarProducto(c, b) {
    b.disabled = true;
    const { error } = await cliente.rpc('admin_precio_guardar', {
      p_id: null, p_juego: $('juegoPrecios').value, p_paquete: String(c.nombre || 'Paquete').slice(0, 80), p_producto: c.producto,
      p_cantidad: 1, p_precio_manual: null, p_activo: true, p_orden: null,
    });
    if (error) { alert(textoError(error, 'No se pudo agregar.')); b.disabled = false; return; }
    cargarPrecios();
  }

  $('btnTraerProductos').addEventListener('click', async () => {
    const b = $('btnTraerProductos');
    const juego = $('juegoPrecios').value;
    b.disabled = true;
    $('estadoCatalogo').textContent = 'Preguntando a Central One…';
    try {
      const { data: s } = await cliente.auth.getSession();
      const res = await fetch(`/api/juego?juego=${juego}&accion=traer_productos`, {
        method: 'POST', headers: { Authorization: 'Bearer ' + ((s && s.session && s.session.access_token) || '') },
      });
      const r = await res.json();
      $('estadoCatalogo').textContent = r.status === 'success'
        ? `✅ Central One tiene ${r.total} productos de este juego (${r.conStock} con stock). Costos y stock actualizados.`
        : (r.message || 'No se pudo traer el catálogo.');
      if (r.status === 'success') await cargarPrecios();
    } catch (e) {
      $('estadoCatalogo').textContent = 'No se pudo conectar. Intenta de nuevo.';
    } finally {
      b.disabled = false;
    }
  });

  $('juegoPrecios').addEventListener('change', cargarPrecios);

  // Avisos de Central One de este juego (centralone_cambios): se agotó, volvió, cambió el costo
  function pintarCambios(lista) {
    const ul = $('listaCambios');
    ul.replaceChildren();
    if (!lista.length) { ul.append(el('li', 'vacio', 'Sin avisos de Central One en los últimos 7 días (o todavía no están activados).')); return; }
    const TEXTO = { agotado: ['Se agotó', 'etiqueta--problema'], fuera: ['Salió del catálogo', 'etiqueta--problema'], repuesto: ['Volvió el stock', 'etiqueta--completado'], dentro: ['Entró al catálogo', 'etiqueta--completado'], precio: ['Cambió el costo', 'etiqueta--en_revision'] };
    lista.forEach((c) => {
      const [texto, clase] = TEXTO[c.tipo] || [c.tipo, ''];
      const li = el('li', 'pedido');
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', c.nombre || 'Producto'), el('span', 'etiqueta ' + clase, texto));
      li.append(cabeza, el('span', 'precio-detalle', `${fecha(c.fecha)}${c.tipo === 'precio' ? ` · $${Number(c.antes)} → $${Number(c.despues)}` : ''}`));
      ul.append(li);
    });
  }

  // Prueba en paralelo: lo que la hoja cobra distinto de Supabase (precios_diferencias)
  function pintarDiferencias(lista) {
    const ul = $('listaDiferencias');
    if (!ul) return;   // la prueba en paralelo terminó: la tienda ya cobra con Supabase
    ul.replaceChildren();
    if (!lista.length) { ul.append(el('li', 'vacio', '✅ Sin diferencias en este juego (o todavía nadie abrió la tienda desde el último cambio).')); return; }
    lista.forEach((d) => {
      const li = el('li', 'pedido');
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', d.paquete), el('span', 'etiqueta etiqueta--en_revision', 'Diferente'));
      const texto = d.precio_hoja === null ? `No está en la hoja. Aquí: ${bs(d.precio_supabase)} Bs`
        : d.precio_supabase === null ? `Hoja: ${bs(d.precio_hoja)} Bs. Aquí no está (o no tiene precio)`
        : `Hoja: ${bs(d.precio_hoja)} Bs · aquí: ${bs(d.precio_supabase)} Bs (${d.precio_supabase > d.precio_hoja ? '+' : ''}${bs(d.precio_supabase - d.precio_hoja)})`;
      li.append(cabeza, el('span', '', texto), el('span', 'precio-detalle', `Visto ${hace(d.visto)}`));
      ul.append(li);
    });
  }

  $('formCostoPartida').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const costo = Number($('costoPartida').value);
    if (!(Number.isInteger(costo) && costo >= 1)) return;
    const { error } = await cliente.rpc('admin_juego_ajustes', { p_costo: costo, p_bs_por_ficha: Number(preciosDatos && preciosDatos.bs_por_ficha) || Number($('bsPorFicha').value) });
    if (error) { alert(textoError(error, 'No se pudo guardar.')); return; }
    $('costoPartida').blur();
    cargarPrecios();
  });
  $('formBsFicha').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const bsFicha = Number($('bsPorFicha').value);
    if (!(bsFicha > 0)) return;
    const { error } = await cliente.rpc('admin_juego_ajustes', { p_costo: Number(preciosDatos && preciosDatos.costo_partida) || Number($('costoPartida').value), p_bs_por_ficha: bsFicha });
    if (error) { alert(textoError(error, 'No se pudo guardar.')); return; }
    $('bsPorFicha').blur();
    cargarPrecios();
  });
  $('formTasaPrecios').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const tasa = Number($('tasaPrecios').value);
    const antes = preciosDatos && Number(preciosDatos.tasa);
    if (!(tasa > 0)) return;
    if (antes && Math.abs(tasa - antes) / antes > 0.1 && !confirm(`El dólar pasa de ${bs(antes)} a ${bs(tasa)} Bs (${Math.round(((tasa - antes) / antes) * 100)} %).\n\n¿Seguro? Cambia todos los precios automáticos.`)) return;
    const { error } = await cliente.rpc('admin_tasa_guardar', { p_tasa: tasa });
    if (error) { alert(textoError(error, 'No se pudo guardar el dólar.')); return; }
    $('tasaPrecios').blur();
    cargarPrecios();
  });
  $('formGanancia').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const pct = Number($('gananciaPrecios').value);
    if (!(pct >= 0)) return;
    const { error } = await cliente.rpc('admin_ganancia_guardar', { p_pct: pct });
    if (error) { alert(textoError(error, 'No se pudo guardar la ganancia.')); return; }
    $('gananciaPrecios').blur();
    cargarPrecios();
  });
  $('formPaqueteManual').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const nombre = $('manualNombre').value.trim();
    const precio = Number($('manualPrecio').value);
    if (!nombre || !(precio > 0)) { $('mensajeManual').textContent = 'Escribe el nombre y el precio.'; return; }
    const { error } = await cliente.rpc('admin_precio_guardar', {
      p_id: null, p_juego: $('juegoPrecios').value, p_paquete: nombre, p_producto: '', p_cantidad: 1,
      p_precio_manual: precio, p_activo: true, p_orden: null,
    });
    if (error) { $('mensajeManual').textContent = textoError(error, 'No se pudo agregar.'); return; }
    $('mensajeManual').textContent = `✅ ${nombre} agregado.`;
    $('formPaqueteManual').reset();
    cargarPrecios();
  });

  // ---------------------------------------------------------------- roblox (supabase/roblox.sql)
  // Los códigos son dinero: la base solo devuelve los últimos 4 caracteres (admin_roblox). Los paquetes y
  // sus precios son los de la tabla "precios" (juego "roblox"); los códigos se guardan por la clave del
  // paquete (los números de su nombre: "800 Robux" → "800"), igual que roblox.gs y api/_lib/juegos/roblox.js.
  const claveRoblox = (nombre) => {
    const n = String(nombre || '').replace(/[^0-9]/g, '');
    return n ? (/EE\.?\s*UU|ESTADOS\s+UNIDOS|UNITED\s+STATES|\bUSA?\b/i.test(String(nombre)) ? `${n}-EEUU` : n) : '';
  };
  let robloxPaquetes = [];
  async function cargarRoblox() {
    const [{ data, error }, precios] = await Promise.all([cliente.rpc('admin_roblox'), cliente.rpc('admin_precios', { p_juego: 'roblox' })]);
    if (error || !data) {
      console.error(error);
      $('listaRobloxLibres').replaceChildren(el('li', 'vacio', 'No se pudieron cargar. ¿Ya corriste supabase/roblox.sql?'));
      return;
    }
    $('robloxCentralOne').checked = data.central_one === true;
    const porPaquete = Object.fromEntries((data.paquetes || []).map((p) => [p.paquete, p]));
    robloxPaquetes = (precios.data && precios.data.paquetes) || [];
    preciosDatosRoblox = precios.data || {};
    pintarPaquetesRoblox(porPaquete, (precios.data && precios.data.sin_usar) || []);
    $('kpisRoblox').replaceChildren(...robloxPaquetes.map((p) => {
      const libres = Number((porPaquete[claveRoblox(p.paquete)] || {}).libres) || 0;
      const kpi = el('div', 'kpi' + (libres <= 3 ? ' kpi--aviso' : ''));
      kpi.append(el('small', '', p.paquete), el('strong', '', libres === 0 ? 'Agotado' : `${libres} libres`));
      return kpi;
    }));
    const elegido = $('robloxPaquete').value;
    $('robloxPaquete').replaceChildren(...robloxPaquetes.map((p) => {
      const o = el('option', '', p.paquete);
      o.value = claveRoblox(p.paquete);
      return o;
    }));
    if (elegido) $('robloxPaquete').value = elegido;

    cargarRobloxEntregados(data.ultimos || []);

    const libres = $('listaRobloxLibres');
    libres.replaceChildren();
    if (!(data.libres || []).length) libres.append(el('li', 'vacio', 'No hay códigos sin entregar. Cárgalos arriba.'));
    (data.libres || []).forEach((c) => {
      const li = el('li', 'pedido');
      const fila = el('div', 'borrar-fila');
      const texto = el('div');
      texto.append(el('strong', '', `${c.paquete} Robux · …${c.fin}`), el('span', 'precio-detalle', `Cargado ${corta(c.cargado)}`));
      fila.append(texto, boton('Anular', 'btn-ver btn-ver--peligro', async (b) => {
        if (!confirm(`¿Anular el código …${c.fin} de ${c.paquete} Robux?\n\nYa no se le entregará a nadie. No se puede deshacer.`)) return;
        b.disabled = true;
        const { error: e } = await cliente.rpc('admin_roblox_anular', { p_id: c.id });
        if (e) { alert(textoError(e, 'No se pudo anular.')); b.disabled = false; return; }
        cargarRoblox();
      }));
      li.append(fila);
      libres.append(li);
    });
  }

  // "Entregados: qué código a quién" (admin_roblox_entregados de supabase/roblox-entregados.sql). Si ese SQL
  // aún no está, se muestran los últimos de admin_roblox (solo los últimos 4 caracteres).
  let buscarRobloxTimer = null;
  async function cargarRobloxEntregados(respaldo) {
    const lista = $('listaRobloxEntregados');
    const texto = $('buscarRoblox').value.trim();
    const { data, error } = await cliente.rpc('admin_roblox_entregados', { p_buscar: texto || null });
    if (texto !== $('buscarRoblox').value.trim()) return;   // llegó tarde: ya buscan otra cosa
    let filas = data;
    if (error) {
      console.error(error);
      filas = (respaldo || []).map((c) => ({ paquete: c.paquete, codigo: '…' + c.fin, entregado: c.entregado, id_pedido: c.id_pedido }));
    }
    lista.replaceChildren();
    if (error) lista.append(el('li', 'vacio', 'Para ver el código completo y a quién, corre supabase/roblox-entregados.sql en Supabase.'));
    if (!(filas || []).length) {
      lista.append(el('li', 'vacio', texto ? 'Nada coincide con esa búsqueda.' : 'Todavía no se ha entregado ningún código desde Supabase.'));
      return;
    }
    filas.forEach((c) => {
      const li = el('li', 'pedido');
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', `${c.paquete} Robux → ${c.roblox || 'sin usuario'}`), el('span', 'etiqueta etiqueta--completado', 'Entregado'));
      const codigo = el('div', 'borrar-fila');
      codigo.append(el('strong', 'codigo-nombre', c.codigo));
      if (!error) {
        codigo.append(boton('Copiar', 'btn-ver', async (b) => {
          try { await navigator.clipboard.writeText(c.codigo); b.textContent = '¡Copiado!'; } catch (e) { b.textContent = c.codigo; }
        }));
      }
      const datos = [c.entregado ? fecha(c.entregado) : '', c.referencia ? `ref. …${c.referencia}` : '',
        c.precio ? `${bs(c.precio)} Bs` : '', c.codigo_descuento ? `código ${c.codigo_descuento}` : '', c.correo || ''].filter(Boolean);
      li.append(cabeza, codigo, el('span', '', datos.join(' · ')));
      if (c.estado && c.estado !== 'completado') li.append(el('span', 'precio-detalle', `Pedido en estado: ${ESTADOS[c.estado] || c.estado}`));
      lista.append(li);
    });
  }
  $('buscarRoblox').addEventListener('input', () => {
    clearTimeout(buscarRobloxTimer);
    buscarRobloxTimer = setTimeout(() => cargarRobloxEntregados([]), 300);
  });

  // ------------------------------------------------------------------ pestaña Códigos
  // TODOS los pedidos que entregan código (admin_codigos_entregados de supabase/codigos-entregados.sql):
  // código completo, la referencia del pago que se usó y el cliente, para saber cuál darle a cada reclamo.
  // Los que quedaron sin código se recuperan de Central One con accion=codigo_buscar (api/_lib/codigo-buscar.js)
  // y se guardan en el pedido: el cliente lo vuelve a ver en su perfil.
  const ETIQUETA_CODIGO = {
    completado: 'completado', en_proceso: 'pendiente', pendiente: 'pendiente', incompleto: 'pendiente',
    en_revision: 'problema', problema: 'problema', reembolsado: 'reembolsado',
  };
  let buscarCodigosTimer = null;
  async function cargarCodigosEntregados() {
    const lista = $('listaCodigosEntregados');
    const texto = $('buscarCodigos').value.trim();
    const juego = $('filtroJuegoCodigos').value;
    lista.replaceChildren(el('li', 'vacio', 'Cargando…'));
    const { data, error } = await cliente.rpc('admin_codigos_entregados', { p_buscar: texto || null, p_juego: juego || null });
    // Llegó tarde: ya buscan otra cosa
    if (texto !== $('buscarCodigos').value.trim() || juego !== $('filtroJuegoCodigos').value) return;
    lista.replaceChildren();
    if (error) {
      console.error(error);
      lista.append(el('li', 'vacio', 'No se pudieron cargar. ¿Ya corriste supabase/codigos-entregados.sql en Supabase?'));
      return;
    }
    const filas = data || [];
    if (!filas.length) {
      lista.append(el('li', 'vacio', texto || juego ? 'Nada coincide con esa búsqueda.' : 'Todavía no hay pedidos con código.'));
      return;
    }
    const faltan = filas.filter((c) => !c.codigo).length;
    if (faltan) lista.append(el('li', 'vacio', `⚠️ ${faltan} pedido(s) sin código guardado: usa "🔎 Buscar código" para recuperarlo y enviárselo al cliente.`));
    filas.forEach((c) => lista.append(tarjetaCodigoEntregado(c)));
  }

  function tarjetaCodigoEntregado(c) {
    const li = el('li', 'pedido');
    const cabeza = el('div', 'pedido-cabeza');
    cabeza.append(el('strong', '', `${JUEGOS[c.juego] || c.juego} · ${c.paquete}`),
      el('span', 'etiqueta etiqueta--' + (ETIQUETA_CODIGO[c.estado] || 'pendiente'), ESTADOS[c.estado] || c.estado));
    li.append(cabeza);
    if (c.codigo) {
      const fila = el('div', 'borrar-fila');
      fila.append(el('strong', 'codigo-nombre', c.codigo));
      fila.append(boton('Copiar', 'btn-ver', async (b) => {
        try { await navigator.clipboard.writeText(c.codigo); b.textContent = '¡Copiado!'; } catch (e) { b.textContent = c.codigo; }
      }));
      li.append(fila);
    } else {
      const fila = el('div', 'borrar-fila');
      fila.append(el('span', 'precio-detalle', 'Sin código guardado.'));
      fila.append(boton('🔎 Buscar código', 'btn-ver', async (b) => {
        b.disabled = true;
        b.textContent = 'Buscando…';
        try {
          const r = await llamarAdmin('codigo_buscar', { idPedido: c.id_pedido });
          if (r.status === 'success' && r.codigo) {
            await navigator.clipboard.writeText(r.codigo).catch(() => {});
            alert(`✅ Código encontrado (copiado al portapapeles y guardado en el pedido):\n\n${r.codigo}`);
            await cargarCodigosEntregados().catch(() => {});
            return;
          }
          alert(r.message || 'No se encontró el código en Central One.');
        } catch (e) {
          alert('No se pudo consultar Central One. Intenta de nuevo.');
        }
        b.disabled = false;
        b.textContent = '🔎 Buscar código';
      }));
      li.append(fila);
      if (c.nota_admin) li.append(el('span', 'precio-detalle', String(c.nota_admin).slice(0, 200)));
    }
    // Referencias: la COMPLETA del pago que se usó (tabla pagos) y los últimos 6 que escribió el cliente
    const refs = [c.referencias_pago ? `pago ${c.referencias_pago}` : '', c.referencia ? `cliente …${c.referencia}` : ''].filter(Boolean).join(' · ');
    const quien = [c.correo || '', c.whatsapp || '', c.cuenta || ''].filter(Boolean).join(' · ');
    li.append(el('span', '', [fecha(c.creado), refs, c.precio ? `${bs(c.precio)} Bs` : '', quien].filter(Boolean).join(' · ')));
    // Enviar el código por WhatsApp a la cuenta (si dejó su número) con el mensaje listo
    if (c.codigo && c.whatsapp) {
      const acciones = el('div', 'acciones-cuenta');
      acciones.append(enlaceWhatsapp(c.whatsapp, `Hola, soy Level Up 🎮. Aquí tienes tu código de ${c.paquete}: ${c.codigo}`));
      li.append(acciones);
    }
    return li;
  }
  $('buscarCodigos').addEventListener('input', () => {
    clearTimeout(buscarCodigosTimer);
    buscarCodigosTimer = setTimeout(() => cargarCodigosEntregados().catch(() => {}), 300);
  });
  $('filtroJuegoCodigos').addEventListener('change', () => { cargarCodigosEntregados().catch(() => {}); });

  // Paquetes: precio, unión con Central One y crear nuevos (admin_precio_guardar de supabase/precios.sql)
  function opcionesCentralOne(select, sinUsar, actual) {
    const opciones = [el('option', '', 'Ninguno: solo mis códigos')];
    opciones[0].value = '';
    const lista = sinUsar.slice();
    if (actual && !lista.some((c) => c.producto === actual)) lista.unshift({ producto: actual, nombre: 'Producto actual', costo_usd: null });
    lista.forEach((c) => {
      const o = el('option', '', `${c.nombre || c.producto}${c.costo_usd !== null ? ` · $${Number(c.costo_usd)}` : ''}${c.en_stock === false ? ' · sin stock' : ''}`);
      o.value = c.producto;
      opciones.push(o);
    });
    select.replaceChildren(...opciones);
    select.value = actual || '';
  }

  function pintarPaquetesRoblox(porPaquete, sinUsar) {
    const lista = $('listaPaquetesRoblox');
    lista.replaceChildren();
    if (!robloxPaquetes.length) lista.append(el('li', 'vacio', 'No hay paquetes. Crea uno abajo.'));
    robloxPaquetes.forEach((p) => {
      const libres = Number((porPaquete[claveRoblox(p.paquete)] || {}).libres) || 0;
      const li = el('li', 'pedido' + (p.activo ? '' : ' codigo--inactivo'));
      const cabeza = el('div', 'pedido-cabeza');
      const etiquetas = el('span', 'etiquetas');
      etiquetas.append(el('span', 'etiqueta ' + (libres > 0 ? 'etiqueta--completado' : 'etiqueta--problema'), libres > 0 ? `${libres} códigos` : 'Sin códigos'));
      if (p.producto) etiquetas.append(el('span', 'etiqueta etiqueta--pendiente', 'Central One'));
      if (!p.activo) etiquetas.append(el('span', 'etiqueta etiqueta--reembolsado', 'Oculto'));
      cabeza.append(el('strong', '', p.paquete), etiquetas);
      li.append(cabeza, el('span', 'precio-final', p.precio !== null ? `${bs(p.precio)} Bs` : 'Sin precio'));
      if (p.producto && p.costo_usd !== null && preciosDatosRoblox.tasa) {
        const costoBs = Number(p.costo_usd) * Number(preciosDatosRoblox.tasa);
        li.append(el('span', 'precio-detalle', `En Central One te cuesta $${Number(p.costo_usd)} = ${bs(costoBs)} Bs${p.en_stock ? '' : ' · sin stock allí'}`));
      }
      const acciones = el('div', 'acciones-cuenta');
      acciones.append(
        boton('Editar', 'btn-ver', () => editarPaqueteRoblox(p, li, sinUsar)),
        boton(p.activo ? 'Ocultar' : 'Mostrar', 'btn-ver', (b) => guardarPaqueteRoblox(p, { activo: !p.activo }, b)));
      li.append(acciones);
      lista.append(li);
    });
    opcionesCentralOne($('nuevoRobloxProducto'), sinUsar, '');
  }
  let preciosDatosRoblox = {};

  async function guardarPaqueteRoblox(p, cambios, b) {
    if (b) b.disabled = true;
    const v = Object.assign({ paquete: p.paquete, precio_manual: p.precio_manual, producto: p.producto || '', activo: p.activo }, cambios);
    const { error } = await cliente.rpc('admin_precio_guardar', {
      p_id: p.id, p_juego: 'roblox', p_paquete: v.paquete, p_producto: v.producto, p_cantidad: 1,
      p_precio_manual: v.precio_manual === null || v.precio_manual === '' ? null : Number(v.precio_manual), p_activo: v.activo, p_orden: null,
    });
    if (error) { if (b) b.disabled = false; return textoError(error, 'No se pudo guardar.'); }
    cargarRoblox();
    return '';
  }

  function editarPaqueteRoblox(p, li, sinUsar) {
    const abierto = li.querySelector('.editar-codigo');
    if (abierto) { abierto.remove(); return; }
    const form = el('form', 'formulario editar-codigo');
    form.noValidate = true;
    const inPrecio = el('input'); inPrecio.type = 'number'; inPrecio.inputMode = 'decimal'; inPrecio.min = '0'; inPrecio.step = '0.01';
    inPrecio.value = p.precio_manual !== null ? String(Number(p.precio_manual)) : '';
    const selProducto = el('select');
    opcionesCentralOne(selProducto, sinUsar, p.producto || '');
    const campo = (texto, input) => { const l = el('label', 'campo', texto); l.append(input); return l; };
    const mensaje = el('p', 'mensaje-form'); mensaje.setAttribute('role', 'status');
    const guardar = el('button', 'btn btn--chico', 'Guardar'); guardar.type = 'submit';
    form.append(campo('Precio (Bs)', inPrecio), campo('Producto de Central One', selProducto), guardar, mensaje);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!(Number(inPrecio.value) > 0)) { mensaje.textContent = 'Escribe el precio en Bs.'; return; }
      guardar.disabled = true;
      const fallo = await guardarPaqueteRoblox(p, { precio_manual: inPrecio.value, producto: selProducto.value });
      guardar.disabled = false;
      if (fallo) mensaje.textContent = fallo;
    });
    li.append(form);
    inPrecio.focus();
  }

  $('formNuevoRoblox').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const msg = $('mensajeNuevoRoblox');
    const nombre = $('nuevoRobloxNombre').value.trim();
    const precio = Number($('nuevoRobloxPrecio').value);
    if (!claveRoblox(nombre)) { msg.textContent = 'El nombre tiene que llevar los Robux, por ejemplo "800 Robux".'; return; }
    if (robloxPaquetes.some((p) => claveRoblox(p.paquete) === claveRoblox(nombre))) { msg.textContent = 'Ya hay un paquete con esos Robux.'; return; }
    if (!(precio > 0)) { msg.textContent = 'Escribe el precio en Bs.'; return; }
    const { error } = await cliente.rpc('admin_precio_guardar', {
      p_id: null, p_juego: 'roblox', p_paquete: nombre, p_producto: $('nuevoRobloxProducto').value, p_cantidad: 1,
      p_precio_manual: precio, p_activo: true, p_orden: null,
    });
    if (error) { msg.textContent = textoError(error, 'No se pudo crear.'); return; }
    msg.textContent = `✅ ${nombre} creado. Ahora cárgale códigos abajo (o activa Central One si lo uniste a un producto).`;
    $('formNuevoRoblox').reset();
    await cargarRoblox();
    $('robloxPaquete').value = claveRoblox(nombre);
  });

  $('robloxCentralOne').addEventListener('change', async () => {
    const activo = $('robloxCentralOne').checked;
    if (activo && !confirm('¿Activar la compra en Central One?\n\nCuando un paquete unido a Central One se quede sin códigos, la tienda lo seguirá vendiendo y comprará el código con tu saldo de Central One.')) {
      $('robloxCentralOne').checked = false;
      return;
    }
    const { error } = await cliente.rpc('admin_roblox_central_one', { p_activo: activo });
    if (error) { $('robloxCentralOne').checked = !activo; $('mensajeCentralOne').textContent = textoError(error, 'No se pudo cambiar.'); return; }
    $('mensajeCentralOne').textContent = activo ? '✅ Activado: los paquetes unidos a Central One se venden aunque no tengan códigos.' : 'Desactivado: sin códigos, el paquete sale Agotado.';
  });

  $('btnTraerRoblox').addEventListener('click', async () => {
    const b = $('btnTraerRoblox');
    b.disabled = true;
    $('estadoTraerRoblox').textContent = 'Preguntando a Central One…';
    try {
      const { data: s } = await cliente.auth.getSession();
      const res = await fetch('/api/juego?juego=roblox&accion=traer_productos', {
        method: 'POST', headers: { Authorization: 'Bearer ' + ((s && s.session && s.session.access_token) || '') },
      });
      const r = await res.json();
      $('estadoTraerRoblox').textContent = r.status === 'success'
        ? `✅ Central One tiene ${r.total} productos de Roblox (${r.conStock} con stock). Ya puedes unirlos a tus paquetes.`
        : (r.message || 'No se pudo traer el catálogo.');
      if (r.status === 'success') await cargarRoblox();
    } catch (e) {
      $('estadoTraerRoblox').textContent = 'No se pudo conectar. Intenta de nuevo.';
    } finally {
      b.disabled = false;
    }
  });

  $('formRoblox').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const msg = $('mensajeRoblox');
    const codigos = $('robloxCodigos').value.split(/[\r\n,;]+/).map((c) => c.replace(/\s/g, '')).filter(Boolean);
    if (!codigos.length) { msg.textContent = 'Pega al menos un código.'; return; }
    if (codigos.length > 500) { msg.textContent = 'Máximo 500 códigos por vez.'; return; }
    const paquete = $('robloxPaquete').value;
    if (!paquete) { msg.textContent = 'Primero crea el paquete.'; return; }
    if (!confirm(`¿Guardar ${codigos.length} código${codigos.length === 1 ? '' : 's'} en ${$('robloxPaquete').selectedOptions[0].textContent}?\n\nRevisa que sea el paquete correcto: un código en el paquete equivocado le daría al cliente otra cantidad de Robux.`)) return;
    $('btnCargarRoblox').disabled = true;
    const { data, error } = await cliente.rpc('admin_roblox_cargar', { p_paquete: paquete, p_codigos: codigos });
    $('btnCargarRoblox').disabled = false;
    if (error || !data) { msg.textContent = textoError(error, 'No se pudieron guardar.'); return; }
    msg.textContent = `✅ ${data.nuevos} nuevo${data.nuevos === 1 ? '' : 's'} en ${$('robloxPaquete').selectedOptions[0].textContent}`
      + (data.repetidos ? ` · ${data.repetidos} ya estaban (no se repiten)` : '')
      + (data.invalidos ? ` · ${data.invalidos} con caracteres raros (no se guardaron)` : '') + '.';
    $('robloxCodigos').value = '';
    cargarRoblox();
  });

  // ---------------------------------------------------------------- descargar ventas en Excel
  // Tabla "recargas" (todas las tiendas) entre dos fechas de Venezuela. Reemplaza la pestaña "finalizados"
  // de las hojas. .xlsx con SheetJS (se descarga solo al tocar el botón); si no carga, .csv para Excel.
  const XLSX_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
  const diaVE = (ms) => new Date(ms - 4 * 36e5).toISOString().slice(0, 10);
  $('excelHasta').value = diaVE(Date.now());
  $('excelDesde').value = diaVE(Date.now() - 6 * 864e5);
  // "2026-11-15 12:19" en hora de Venezuela (Excel lo reconoce como fecha)
  const fechaExcel = (iso) => new Date(new Date(iso).getTime() - 4 * 36e5).toISOString().slice(0, 16).replace('T', ' ');
  function cargarXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise((ok, falla) => {
      const s = document.createElement('script');
      s.src = XLSX_CDN; s.async = true; s.crossOrigin = 'anonymous';
      s.onload = () => (window.XLSX ? ok(window.XLSX) : falla(new Error('sin XLSX')));
      s.onerror = () => falla(new Error('no cargó SheetJS'));
      document.head.appendChild(s);
    });
  }
  function descargar(contenido, nombre, tipo) {
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([contenido], { type: tipo }));
    a.download = nombre;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  // Respaldo: CSV con ";" y coma decimal, como lo abre Excel en español
  function csvParaExcel(datos) {
    const columnas = Object.keys(datos[0]);
    const celda = (v) => {
      const t = typeof v === 'number' ? v.toFixed(2).replace('.', ',') : String(v ?? '');
      // Que Excel no lo tome como fórmula
      const seguro = /^[=+\-@]/.test(t) ? `'${t}` : t;
      return /[;"\n]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
    };
    return '﻿' + [columnas.join(';'), ...datos.map((f) => columnas.map((c) => celda(f[c])).join(';'))].join('\r\n');
  }
  $('formExcel').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const msg = $('mensajeExcel');
    const d = $('excelDesde').value;
    const h = $('excelHasta').value;
    if (!d || !h || d > h) { msg.textContent = 'Elige las fechas ("Desde" no puede ser después de "Hasta").'; return; }
    const desde = new Date(`${d}T00:00:00-04:00`);
    const hasta = new Date(new Date(`${h}T00:00:00-04:00`).getTime() + 864e5);
    const soloEstado = $('excelEstado').value;
    $('btnExcel').disabled = true;
    msg.textContent = 'Preparando…';
    try {
      const filas = await leerTodo(() => {
        let q = cliente.from('recargas')
          .select('creado,juego,paquete,cuenta,id_jugador,zona,precio,referencia,estado,codigo_descuento,id_pedido,nota_admin')
          .gte('creado', desde.toISOString()).lt('creado', hasta.toISOString()).order('creado', { ascending: true });
        if (soloEstado) q = q.eq('estado', soloEstado);
        return q;
      });
      if (!filas.length) { msg.textContent = 'No hay pedidos en esas fechas.'; return; }
      const datos = filas.map((r) => ({
        'Fecha (Venezuela)': fechaExcel(r.creado), 'Juego': JUEGOS[r.juego] || r.juego, 'Paquete': r.paquete || '',
        'Cuenta': r.cuenta || '', 'ID jugador': r.id_jugador || '', 'Zona': r.zona || '', 'Precio (Bs)': Number(r.precio || 0),
        'Referencia (últimos dígitos)': r.referencia || '', 'Estado': ESTADOS[r.estado] || r.estado,
        'Código de creador': r.codigo_descuento || '', 'Pedido': r.id_pedido, 'Nota': r.nota_admin || '',
      }));
      const nombre = `ventas-levelup-${d}-a-${h}`;
      try {
        const X = await cargarXlsx();
        const hoja = X.utils.json_to_sheet(datos);
        hoja['!cols'] = [18, 14, 26, 22, 14, 6, 12, 14, 14, 16, 38, 40].map((wch) => ({ wch }));
        const libro = X.utils.book_new();
        X.utils.book_append_sheet(libro, hoja, 'Ventas');
        X.writeFile(libro, `${nombre}.xlsx`);
      } catch (e) {
        console.error(e);
        descargar(csvParaExcel(datos), `${nombre}.csv`, 'text/csv;charset=utf-8');
      }
      const total = datos.reduce((s, f) => s + f['Precio (Bs)'], 0);
      msg.textContent = `✅ Descargado: ${datos.length} pedidos · ${bs(total)} Bs.`;
    } catch (error) {
      console.error(error);
      msg.textContent = 'No se pudo leer las ventas. Intenta de nuevo.';
    } finally {
      $('btnExcel').disabled = false;
    }
  });

  // ---------------------------------------------------------------- revisión (supabase/revision.sql)
  // Pedidos con problema de todas las tiendas y sus incidencias (lo que antes había que buscar en la
  // pestaña "errores" de cada hoja). Resolver cambia el estado del pedido (admin_revision_resolver).
  const NOMBRE_JUEGO = Object.assign({}, JUEGOS);
  let ultimaRevision = { abiertos: [], sueltas: [] };

  // "Marcar todas como entregadas": lo mismo que "✅ Ya la entregué" en cada pedido de la lista (fichas,
  // comisión del creador y el cliente la ve entregada) y cierra las incidencias sin pedido. Una tras otra,
  // nunca en paralelo, y solo las que se ven en la lista en ese momento.
  $('btnEntregarTodas').addEventListener('click', async () => {
    const { abiertos, sueltas } = ultimaRevision;
    if (!abiertos.length && !sueltas.length) return;
    const partes = [abiertos.length && `${abiertos.length} recarga(s) pasan a ENTREGADA`, sueltas.length && `${sueltas.length} aviso(s) sin pedido se cierran`].filter(Boolean);
    if (!confirm(`¿Marcar TODO lo de "Para revisar" como resuelto?\n\n• ${partes.join('\n• ')}\n\nLos clientes las verán entregadas en su perfil, y suman fichas y comisión del creador si aplica. Hazlo solo si ya las entregaste todas.`)) return;
    const b = $('btnEntregarTodas');
    const msg = $('mensajeRevision');
    b.disabled = true;
    let listas = 0;
    const fallos = [];
    for (const p of abiertos) {
      msg.textContent = `Marcando ${listas + fallos.length + 1} de ${abiertos.length + sueltas.length}…`;
      const { error } = await cliente.rpc('admin_revision_resolver', { p_id_pedido: p.id_pedido, p_accion: 'entregado', p_nota: null, p_incidencia: null });
      if (error) { console.error(error); fallos.push(`${p.paquete} (${p.cuenta || p.id_pedido})`); } else listas++;
    }
    for (const i of sueltas) {
      msg.textContent = `Marcando ${listas + fallos.length + 1} de ${abiertos.length + sueltas.length}…`;
      const { error } = await cliente.rpc('admin_revision_resolver', { p_id_pedido: '', p_accion: 'entregado', p_nota: null, p_incidencia: i.id });
      if (error) { console.error(error); fallos.push(`aviso ${i.paquete || i.id}`); } else listas++;
    }
    msg.textContent = fallos.length ? `✅ ${listas} listas. ❌ No se pudieron marcar: ${fallos.join(', ')}.` : `✅ Listo: ${listas} marcadas.`;
    b.disabled = false;
    cargarRevision();
    cargarPedidos();
  });

  async function cargarRevision() {
    const { data, error } = await cliente.rpc('admin_revision');
    const lista = $('listaRevision');
    if (error || !data) {
      console.error(error);
      lista.replaceChildren(el('li', 'vacio', 'No se pudo cargar. ¿Ya corriste supabase/revision.sql?'));
      return;
    }
    // Los pagos rechazados en "Revisar pagos" quedan "problema" para que el cliente vea el motivo, pero ya
    // están resueltos: no se cuentan aquí (api/_lib/pagos-manual.js, motivo_fallo "pago_rechazado")
    const abiertos = (data.abiertos || []).filter((p) => p.motivo_fallo !== 'pago_rechazado');
    const sueltas = data.sueltas || [];
    const total = abiertos.length + sueltas.length;
    ultimaRevision = { abiertos, sueltas };
    $('btnEntregarTodas').hidden = total === 0;
    $('contadorRevision').hidden = total === 0;
    $('contadorRevision').textContent = total;
    lista.replaceChildren();
    if (!total) lista.append(el('li', 'vacio', '✅ No hay nada que revisar.'));
    abiertos.forEach((p) => lista.append(tarjetaRevision(p)));
    sueltas.forEach((i) => lista.append(tarjetaSuelta(i)));

    const resueltas = $('listaResueltas');
    resueltas.replaceChildren();
    if (!(data.resueltos || []).length) resueltas.append(el('li', 'vacio', 'Todavía no has resuelto ninguna desde el panel.'));
    (data.resueltos || []).forEach((p) => {
      const li = el('li', 'pedido');
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', `${NOMBRE_JUEGO[p.juego] || p.juego} · ${p.paquete}`), el('span', 'etiqueta etiqueta--' + p.estado, ESTADOS[p.estado] || p.estado));
      li.append(cabeza, el('span', '', `${p.cuenta || ''}${p.precio ? ` · ${bs(p.precio)} Bs` : ''} · resuelta ${fecha(p.revisado)}`));
      if (p.nota_admin) li.append(el('span', 'precio-detalle', `📝 ${p.nota_admin}`));
      resueltas.append(li);
    });
  }

  function lineaIncidencia(i) {
    const caja = el('div', 'incidencia');
    caja.append(el('strong', '', `${i.fase || 'Problema'} · ${fecha(i.creado)}`));
    if (i.motivo) caja.append(el('span', '', i.motivo));
    if (i.estado_pago) caja.append(el('span', 'incidencia-pago', `Pago: ${i.estado_pago}`));
    if (i.comprobante) {
      const a = el('a', 'enlace-comprobante', 'Ver comprobante');
      a.href = i.comprobante; a.target = '_blank'; a.rel = 'noopener';
      caja.append(a);
    }
    return caja;
  }

  async function resolver(idPedido, accion, nota, incidencia, b) {
    if (b) b.disabled = true;
    const { error } = await cliente.rpc('admin_revision_resolver', { p_id_pedido: idPedido || '', p_accion: accion, p_nota: nota || null, p_incidencia: incidencia || null });
    if (error) { if (b) b.disabled = false; alert(textoError(error, 'No se pudo guardar.')); return; }
    cargarRevision();
    cargarPedidos();
  }

  function botonesResolver(p, li) {
    const acciones = el('div', 'acciones-cuenta');
    if (p.telefono) {
      acciones.append(enlaceWhatsapp(p.telefono,
        `Hola, te escribimos de Level Up por tu recarga de ${NOMBRE_JUEGO[p.juego] || p.juego} (${p.paquete}${p.referencia ? `, referencia …${p.referencia}` : ''}).`));
    }
    acciones.append(
      boton('✅ Ya la entregué', 'btn-ver btn-pagar', (b) => {
        if (confirm(`¿Marcar como ENTREGADA la recarga de ${p.paquete} (${p.cuenta || ''})?\n\nEl cliente la verá entregada en su perfil, y suma fichas y comisión del creador si aplica.`)) resolver(p.id_pedido, 'entregado', '', null, b);
      }),
      boton('↩️ Devolví el pago', 'btn-ver', (b) => {
        if (confirm(`¿Marcar como REEMBOLSADA la recarga de ${p.paquete} (${p.cuenta || ''})?\n\nEl cliente la verá reembolsada en su perfil.`)) resolver(p.id_pedido, 'reembolsado', '', null, b);
      }),
      boton('📝 Nota', 'btn-ver', () => {
        const nota = prompt('Nota para ti (solo la ves tú):', p.nota_admin || '');
        if (nota !== null) resolver(p.id_pedido, 'nota', nota, null, null);
      }));
    // Recargas de Central One: preguntarle qué pasó y volver a pedirla (api/_lib/revision.js)
    if (RECARGA_CENTRAL_ONE.has(p.juego)) {
      const salida = el('p', 'mensaje-form');
      salida.setAttribute('role', 'status');
      acciones.prepend(
        boton('🔎 Verificar estado', 'btn-ver', (b) => verificarRecarga(p, b, salida)),
        boton('🔁 Hacer de nuevo', 'btn-ver', (b) => rehacerRecarga(p, b, salida)));
      li.append(salida);
    }
    return acciones;
  }

  // ---------------------------------------------------------------- manuales (supabase/manuales.sql)
  // Pedidos de FC Mobile, COD Mobile y Clash Royale: la lista sale de "pedidos_manuales" (sin la contraseña);
  // la contraseña la descifra Vercel solo para el administrador (accion=clave). El estado lo cambia
  // admin_manual_estado (también la fila de "recargas" que ve el cliente; "completado" borra la contraseña).
  const ABIERTOS_MANUALES = ['pendiente', 'en_proceso', 'incompleto', 'problema'];
  async function cargarManuales() {
    const lista = $('listaManuales');
    const [{ data, error }, conClave, hechas] = await Promise.all([
      cliente.from('pedidos_manuales').select('id_pedido,juego,paquete,precio,pagado,referencia,metodo,usuario,telefono,estado,nota,comprobante,codigo_descuento,creado')
        .in('estado', ABIERTOS_MANUALES).order('creado', { ascending: true }).limit(200),
      cliente.rpc('admin_manuales_con_clave'),
      cliente.from('pedidos_manuales').select('id_pedido,juego,paquete,precio,usuario,estado,actualizado')
        .in('estado', ['completado', 'reembolsado']).order('actualizado', { ascending: false }).limit(15),
    ]);
    if (error || !data) {
      console.error(error);
      lista.replaceChildren(el('li', 'vacio', 'No se pudo cargar. ¿Ya corriste supabase/manuales.sql?'));
      return;
    }
    const guardadas = new Set(conClave.data || []);
    $('contadorManuales').hidden = !data.length;
    $('contadorManuales').textContent = data.length;
    lista.replaceChildren();
    if (!data.length) lista.append(el('li', 'vacio', '✅ No hay recargas manuales por hacer.'));
    data.forEach((p) => lista.append(tarjetaManual(p, guardadas.has(p.id_pedido))));

    const otras = $('listaManualesHechas');
    otras.replaceChildren();
    if (!(hechas.data || []).length) otras.append(el('li', 'vacio', 'Todavía no hay recargas manuales hechas.'));
    (hechas.data || []).forEach((p) => {
      const li = el('li', 'pedido');
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', `${JUEGOS[p.juego] || p.juego} · ${p.paquete}`), el('span', 'etiqueta etiqueta--' + p.estado, ESTADOS[p.estado] || p.estado));
      li.append(cabeza, el('span', '', `${p.usuario} · ${bs(p.precio)} Bs · ${fecha(p.actualizado)}`));
      otras.append(li);
    });
  }

  function tarjetaManual(p, tieneClave) {
    const li = el('li', 'pedido');
    const cabeza = el('div', 'pedido-cabeza');
    cabeza.append(el('strong', '', `${JUEGOS[p.juego] || p.juego} · ${p.paquete}`), el('span', 'etiqueta etiqueta--' + p.estado, ESTADOS[p.estado] || p.estado));
    li.append(cabeza,
      el('span', '', `${horaCorta(p.creado)} · ${bs(p.precio)} Bs (pagó ${bs(p.pagado)}) · ref …${String(p.referencia).slice(-6)}${p.codigo_descuento ? ` · código ${p.codigo_descuento}` : ''}`),
      el('span', '', `${p.metodo}: ${p.usuario}`));
    if (p.nota) li.append(el('span', 'precio-detalle', `📝 ${p.nota}`));
    if (p.comprobante && /^https:\/\//.test(p.comprobante)) {
      const a = el('a', 'enlace-comprobante', 'Ver comprobante');
      a.href = p.comprobante; a.target = '_blank'; a.rel = 'noopener';
      li.append(a);
    }
    const salida = el('p', 'mensaje-form');
    salida.setAttribute('role', 'status');
    const acciones = el('div', 'acciones-cuenta');
    if (p.telefono) {
      acciones.append(enlaceWhatsapp(p.telefono, `Hola, te escribimos de Level Up por tu recarga de ${JUEGOS[p.juego] || p.juego} (${p.paquete}).`));
    }
    if (tieneClave) acciones.append(boton('🔑 Ver contraseña', 'btn-ver', (b) => verClaveManual(p, b, salida)));
    if (p.estado !== 'en_proceso') acciones.append(boton('🔄 La estoy haciendo', 'btn-ver', (b) => estadoManual(p, 'en_proceso', b)));
    acciones.append(
      boton('✅ Hecha', 'btn-ver btn-pagar', (b) => {
        if (confirm(`¿Marcar como HECHA la recarga de ${p.paquete} (${p.usuario})?\n\nSe borra la contraseña y el cliente la ve entregada.`)) estadoManual(p, 'completado', b);
      }),
      boton('❌ Problema', 'btn-ver', (b) => {
        const nota = prompt('¿Qué pasó? (solo lo ves tú)', p.nota || '');
        if (nota !== null) estadoManual(p, 'problema', b, nota);
      }),
      boton('↩️ Devolví el pago', 'btn-ver', (b) => {
        if (confirm(`¿Marcar como REEMBOLSADA la recarga de ${p.paquete} (${p.usuario})?`)) estadoManual(p, 'reembolsado', b);
      }));
    li.append(acciones, salida);
    return li;
  }

  async function estadoManual(p, estadoNuevo, b, nota) {
    if (b) b.disabled = true;
    const { error } = await cliente.rpc('admin_manual_estado', { p_id_pedido: p.id_pedido, p_estado: estadoNuevo, p_nota: nota === undefined ? null : nota });
    if (error) { if (b) b.disabled = false; alert(textoError(error, 'No se pudo guardar.')); return; }
    cargarManuales();
    cargarPedidos();
  }

  async function verClaveManual(p, b, salida) {
    b.disabled = true;
    salida.textContent = 'Descifrando…';
    try {
      const { data: s } = await cliente.auth.getSession();
      const res = await fetch(`/api/juego?juego=${encodeURIComponent(p.juego)}&accion=clave`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ((s && s.session && s.session.access_token) || '') },
        body: JSON.stringify({ idPedido: p.id_pedido }),
      });
      const r = await res.json().catch(() => ({}));
      if (!res.ok || r.status !== 'success') { salida.textContent = r.message || 'No se pudo leer la contraseña.'; b.disabled = false; return; }
      salida.replaceChildren(el('span', '', 'Usuario: '), el('strong', '', r.usuario), el('br'),
        el('span', '', 'Contraseña: '), el('strong', '', r.clave || '(sin contraseña)'));
      // Que no quede a la vista si se deja el panel abierto
      setTimeout(() => { salida.textContent = ''; b.disabled = false; }, 60000);
    } catch (e) {
      console.error(e);
      salida.textContent = 'No se pudo conectar. Intenta de nuevo.';
      b.disabled = false;
    }
  }
  $('actualizarManuales').addEventListener('click', cargarManuales);

  // ---------------------------------------------------------------- canjes (supabase/canjes.sql)
  // Códigos de regalo: crear (admin_canjes_crear), ver quién canjeó y borrar los libres (admin_canje_borrar)
  const ESTADO_CANJE = { libre: ['Libre', 'etiqueta--en_proceso'], entregando: ['En camino', 'etiqueta--pendiente'],
    entregado: ['Entregado', 'etiqueta--completado'], revisar: ['Por revisar', 'etiqueta--problema'] };
  // ---------------------------------------------------------------- Arena (torneo pagado)
  // admin_arena (supabase/arena.sql): partidas con sus jugadores y entregas. Configuración: configuracion "arena"
  // (publico) { activo, paquetes: { freefire, bloodstrike, mobilelegends } }.
  const ESTADO_ARENA = {
    esperando: ['Esperando rival', 'etiqueta--pendiente'], lista: ['Lista', 'etiqueta--en_proceso'], jugando: ['Jugando', 'etiqueta--en_proceso'],
    terminada: ['Terminada', 'etiqueta--completado'], cancelada: ['Sin rival', 'etiqueta--reembolsado'], revisar: ['Revisar', 'etiqueta--en_revision'],
  };
  const ENTREGA_ARENA = { pendiente: 'por enviar', entregando: 'enviando…', entregado: 'entregado ✅', revisar: '⚠️ por revisar' };
  let configArena = { activo: true, paquetes: {} };
  async function cargarArena() {
    const lista = $('listaArena');
    const [{ data, error }, conf] = await Promise.all([
      cliente.rpc('admin_arena', { p_limite: 100 }),
      cliente.from('configuracion').select('valor').eq('clave', 'arena').maybeSingle(),
    ]);
    if (conf && conf.data && conf.data.valor) configArena = conf.data.valor;
    $('arenaActivo').checked = configArena.activo !== false;
    $('arenaFreefire').value = (configArena.paquetes || {}).freefire || '';
    $('arenaBloodstrike').value = (configArena.paquetes || {}).bloodstrike || '';
    $('arenaMobilelegends').value = (configArena.paquetes || {}).mobilelegends || '';
    if (error) { console.error(error); lista.replaceChildren(el('li', 'vacio', 'No se pudo cargar. ¿Ya corriste supabase/arena.sql?')); return; }
    const partidas = data || [];
    const insc = partidas.flatMap((p) => p.jugadores || []);
    const revisar = insc.filter((i) => i.entrega === 'revisar').length + partidas.filter((p) => p.estado === 'revisar').length;
    $('kpiArenaEsperando').textContent = partidas.filter((p) => p.estado === 'esperando').length;
    $('kpiArenaListas').textContent = partidas.filter((p) => p.estado === 'lista' || p.estado === 'jugando').length;
    $('kpiArenaCobrado').textContent = bs(insc.reduce((s, i) => s + (Number(i.monto) || 0), 0));
    $('kpiArenaRevisar').textContent = revisar;
    $('contadorArena').hidden = !revisar;
    $('contadorArena').textContent = revisar;
    lista.replaceChildren();
    if (!partidas.length) { lista.append(el('li', 'vacio', 'Todavía nadie se ha inscrito.')); return; }
    partidas.forEach((p) => {
      const [texto, clase] = ESTADO_ARENA[p.estado] || [p.estado, ''];
      const { li, cuerpo } = filaCompacta({ clave: 'arena:' + p.id, hora: horaCorta(p.creada),
        titulo: `${p.modo === '2v2' ? '2 vs 2' : '1 vs 1'} · ${JUEGOS[p.juego] || p.juego} · ${p.paquete}`, monto: `${bs(p.precio)} Bs`, etiqueta: texto, claseEtiqueta: clase });
      cuerpo.append(el('span', '', `Partida ${p.id} · creada ${fecha(p.creada)}${p.hora ? ` · hora ${fecha(p.hora)}` : ` · vence ${fecha(p.vence)}`}`));
      if (p.ganador !== null && p.ganador !== undefined) cuerpo.append(el('span', '', `Resultado: ${p.ganador === 2 ? 'sin ganador' : `ganó ${p.ganador ? 'Azul' : 'Rojo'}`} ${p.marcador || ''}${p.motivo ? ` · ${p.motivo}` : ''}`));
      else if (p.motivo) cuerpo.append(el('span', '', p.motivo));
      (p.jugadores || []).forEach((j) => {
        cuerpo.append(el('span', 'precio-detalle', `${j.puesto >= 2 ? 'Azul' : 'Rojo'} · ${j.nombre}${j.nick ? ` (${j.nick})` : ''} · ID ${j.id_jugador}${j.zona ? ` (${j.zona})` : ''} · ${j.correo || 'sin correo'} · ref. …${String(j.referencia || '').slice(-6)} · ${bs(j.monto)} Bs`
          + `${j.resultado ? ` · ${j.resultado === 'gano' ? '🏆 ganó' : j.resultado === 'perdio' ? 'perdió' : 'devolución'}` : ''}${j.entrega ? ` · ${ENTREGA_ARENA[j.entrega] || j.entrega}` : ''}${j.entrega_nota && j.entrega !== 'entregado' ? ` (${j.entrega_nota})` : ''}`));
        if (j.entrega === 'revisar') {
          const acciones = el('div', 'acciones-cuenta');
          acciones.append(
            boton('🔁 Enviar de nuevo', 'btn-ver', async (b) => {
              if (!confirm(`¿Enviar de nuevo a ${j.nombre} (ID ${j.id_jugador})? Hazlo solo si en Central One NO llegó.`)) return;
              b.disabled = true;
              const { error: e } = await cliente.rpc('admin_arena_reintentar', { p_id: j.id });
              if (e) { b.disabled = false; alert(textoError(e, 'No se pudo.')); return; }
              b.textContent = 'Se envía en el próximo minuto';
            }),
            boton('✅ Ya lo entregué', 'btn-ver', async (b) => {
              if (!confirm(`¿Marcar como entregado el paquete de ${j.nombre}?`)) return;
              b.disabled = true;
              const { error: e } = await cliente.rpc('admin_arena_entregada', { p_id: j.id });
              if (e) { b.disabled = false; alert(textoError(e, 'No se pudo.')); return; }
              cargarArena();
            }),
          );
          cuerpo.append(acciones);
        }
      });
      lista.append(li);
    });
  }
  // Duelos por fichas (arena_duelos_fichas): los últimos 100
  async function cargarDuelos() {
    const lista = $('listaDuelos');
    const { data, error } = await cliente.from('arena_duelos_fichas').select('sala,tipo,nombres,usuarios,costo,estado,ganador,creado,terminado')
      .order('creado', { ascending: false }).limit(100);
    if (error) { console.error(error); lista.replaceChildren(el('li', 'vacio', 'No se pudo cargar.')); return; }
    const hoy = iniciosVE().dia;
    const deHoy = data.filter((d) => new Date(d.creado) >= hoy);
    $('kpiDuelosHoy').textContent = deHoy.length;
    $('kpiDuelosBot').textContent = deHoy.filter((d) => d.tipo === 'bot').length;
    $('kpiDuelosCobradas').textContent = deHoy.reduce((s, d) => s + d.costo * d.usuarios.length, 0);
    $('kpiDuelosPagadas').textContent = deHoy.reduce((s, d) => s + (d.estado === 'terminado' && d.ganador ? d.costo * 2 : d.estado === 'devuelto' ? d.costo * d.usuarios.length : 0), 0);
    lista.replaceChildren();
    if (!data.length) { lista.append(el('li', 'vacio', 'Todavía no hay duelos por fichas.')); return; }
    const ESTADO = { cobrado: ['Jugando', 'etiqueta--en_proceso'], terminado: ['Terminado', 'etiqueta--completado'], devuelto: ['Devuelto', 'etiqueta--reembolsado'] };
    data.forEach((d) => {
      const nombreDe = (u) => d.nombres[d.usuarios.indexOf(u)] || 'Jugador';
      const rival = d.tipo === 'bot' ? 'bot experto' : nombreDe(d.usuarios[1]);
      const [texto, clase] = ESTADO[d.estado] || [d.estado, ''];
      const resultado = d.estado !== 'terminado' ? '' : d.ganador ? `ganó ${nombreDe(d.ganador)} (+${d.costo * 2})` : 'ganó el bot';
      const { li, cuerpo } = filaCompacta({ clave: 'duelo:' + d.sala, hora: horaCorta(d.creado), titulo: `${nombreDe(d.usuarios[0])} vs ${rival}`,
        monto: resultado, etiqueta: texto, claseEtiqueta: clase });
      cuerpo.append(el('span', '', `Sala ${d.sala} · ${fecha(d.creado)} · ${d.costo} fichas cada uno${d.terminado ? ` · terminó ${fecha(d.terminado)}` : ''}`));
      lista.append(li);
    });
  }
  $('actualizarArena').addEventListener('click', () => { cargarArena(); cargarDuelos(); });
  $('formArena').addEventListener('submit', async (e) => {
    e.preventDefault();
    const valor = {
      activo: $('arenaActivo').checked,
      paquetes: Object.fromEntries([['freefire', 'arenaFreefire'], ['bloodstrike', 'arenaBloodstrike'], ['mobilelegends', 'arenaMobilelegends']]
        .map(([k, id]) => [k, $(id).value.trim()]).filter(([, v]) => v)),
    };
    $('btnArena').disabled = true;
    const { error } = await cliente.from('configuracion').upsert({ clave: 'arena', valor, publico: true, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
    $('btnArena').disabled = false;
    $('mensajeArena').textContent = error ? textoError(error, 'No se pudo guardar.') : '✅ Guardado. La Arena lo toma en menos de un minuto.';
    if (!error) configArena = valor;
  });

  async function cargarCanjes() {
    const lista = $('listaCanjes');
    const [{ data, error }, paquetes] = await Promise.all([
      cliente.from('codigos_regalo').select('codigo,paquete,nota,creado,canjeado,id_jugador,nombre,id_pedido,estado').order('creado', { ascending: false }).limit(300),
      cliente.rpc('admin_precios', { p_juego: 'freefire' }),
    ]);
    // Paquetes de Free Fire para el selector (los que tienen producto de Central One)
    const opciones = ((paquetes && paquetes.data && paquetes.data.paquetes) || []).filter((p) => p.producto && p.activo !== false).map((p) => p.paquete);
    if (opciones.length) {
      const sel = $('canjesPaquete');
      const actual = sel.value;
      sel.replaceChildren(...opciones.map((n) => { const o = el('option', '', n); o.value = n; return o; }));
      sel.value = opciones.includes(actual) ? actual : (opciones.includes('110 Diamantes') ? '110 Diamantes' : opciones[0]);
    }
    if (error) {
      console.error(error);
      lista.replaceChildren(el('li', 'vacio', 'No se pudo cargar. ¿Ya corriste supabase/canjes.sql?'));
      return;
    }
    $('kpiCanjesLibres').textContent = data.filter((c) => !c.canjeado).length;
    $('kpiCanjesUsados').textContent = data.filter((c) => c.canjeado).length;
    $('kpiCanjesEntregados').textContent = data.filter((c) => c.estado === 'entregado').length;
    $('kpiCanjesRevisar').textContent = data.filter((c) => c.estado === 'revisar').length;
    lista.replaceChildren();
    if (!data.length) { lista.append(el('li', 'vacio', 'Todavía no has creado códigos.')); return; }
    data.forEach((c) => {
      const [texto, clase] = ESTADO_CANJE[c.estado] || [c.estado, ''];
      const { li, cuerpo } = filaCompacta({ clave: 'canje:' + c.codigo, hora: horaCorta(c.canjeado || c.creado),
        titulo: c.canjeado ? `${c.codigo} · ${c.nombre || 'sin nombre'}` : c.codigo, monto: c.paquete, etiqueta: texto, claseEtiqueta: clase });
      cuerpo.append(el('span', '', `Creado ${fecha(c.creado)}${c.nota ? ` · ${c.nota}` : ''}`));
      if (c.canjeado) {
        cuerpo.append(el('span', '', `Canjeado ${fecha(c.canjeado)} por ${c.nombre || 'sin nombre'} (ID ${c.id_jugador})`));
        if (c.id_pedido) cuerpo.append(el('span', 'precio-detalle', `Pedido ${c.id_pedido}${c.estado === 'revisar' ? ' · está en Revisión: usa Verificar estado / Hacer de nuevo' : ''}`));
      }
      const acciones = el('div', 'acciones-cuenta');
      acciones.append(boton('📋 Copiar', 'btn-ver', async (b) => {
        try { await navigator.clipboard.writeText(c.codigo); b.textContent = '¡Copiado!'; } catch (e) { b.textContent = c.codigo; }
      }));
      if (!c.canjeado) {
        acciones.append(boton('🗑️ Borrar', 'btn-ver btn-ver--peligro', async (b) => {
          if (!confirm(`¿Borrar el código ${c.codigo}? Ya nadie podrá canjearlo.`)) return;
          b.disabled = true;
          const { data: ok, error: e } = await cliente.rpc('admin_canje_borrar', { p_codigo: c.codigo });
          if (e || !ok) { b.disabled = false; alert(e ? textoError(e, 'No se pudo borrar.') : 'Ya lo canjearon: no se puede borrar.'); }
          cargarCanjes();
        }));
      }
      cuerpo.append(acciones);
      lista.append(li);
    });
  }
  $('formCanjes').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const msg = $('mensajeCanjes');
    const cantidad = Number($('canjesCantidad').value);
    const paquete = $('canjesPaquete').value;
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 50) { msg.textContent = 'Entre 1 y 50 códigos.'; return; }
    if (!confirm(`¿Crear ${cantidad} ${cantidad === 1 ? 'código' : 'códigos'} de ${paquete}?\n\nCada uno lo canjea el primero que llegue. Cada canje gasta saldo de Central One.`)) return;
    $('btnCanjes').disabled = true;
    const { data, error } = await cliente.rpc('admin_canjes_crear', { p_cantidad: cantidad, p_paquete: paquete, p_nota: $('canjesNota').value || null });
    $('btnCanjes').disabled = false;
    if (error) { msg.textContent = textoError(error, 'No se pudieron crear.'); return; }
    const codigos = (data || []).map((x) => (typeof x === 'string' ? x : Object.values(x)[0]));
    msg.textContent = `✅ ${codigos.length} códigos de ${paquete} creados.`;
    $('canjesTexto').value = codigos.join('\n');
    $('canjesNuevos').hidden = false;
    $('canjesNota').value = '';
    cargarCanjes();
  });
  $('btnCopiarCanjes').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('canjesTexto').value); $('btnCopiarCanjes').textContent = '¡Copiados!'; }
    catch (e) { $('canjesTexto').select(); }
    setTimeout(() => { $('btnCopiarCanjes').textContent = '📋 Copiar todos'; }, 2000);
  });
  $('actualizarCanjes').addEventListener('click', cargarCanjes);

  // ---------------------------------------------------------------- ruleta (supabase/ruleta.sql)
  // Ganadores de los últimos 30 días: los que faltan por entregar arriba, con "Ya lo entregué"
  async function cargarRuleta() {
    const lista = $('listaRuleta');
    const desde = new Date(Date.now() - 30 * 864e5).toISOString();
    const [{ data, error }, { count }] = await Promise.all([
      cliente.from('ruleta_giros').select('id_pedido,juego,id_jugador,referencia,premio,entregado,creado')
        .eq('gano', true).gte('creado', desde).order('entregado', { ascending: false, nullsFirst: true }).order('creado', { ascending: false }).limit(50),
      cliente.from('ruleta_giros').select('id_pedido', { count: 'exact', head: true }).gte('creado', iniciosVE().dia.toISOString()),
    ]);
    if (error) {
      console.error(error);
      lista.replaceChildren(el('li', 'vacio', 'No se pudo cargar. ¿Ya corriste supabase/ruleta.sql?'));
      return;
    }
    $('notaRuleta').textContent = `Giros de hoy: ${count ?? 0}. Cada recarga completada gira una vez (1 % de ganar).`;
    lista.replaceChildren();
    if (!data.length) { lista.append(el('li', 'vacio', 'Nadie ha ganado en los últimos 30 días.')); return; }
    data.forEach((g) => {
      const li = el('li', 'pedido' + (g.entregado ? '' : ' revision'));
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', `${JUEGOS[g.juego] || g.juego} · ${g.premio}`),
        el('span', 'etiqueta ' + (g.entregado ? 'etiqueta--completado' : 'etiqueta--incompleto'), g.entregado ? 'Entregado' : 'Por entregar'));
      li.append(cabeza, el('span', '', `ID ${g.id_jugador} · ref. …${g.referencia} · ganó ${fecha(g.creado)}${g.entregado ? ` · entregado ${fecha(g.entregado)}` : ''}`));
      if (!g.entregado) {
        const acciones = el('div', 'acciones-cuenta');
        acciones.append(boton('✅ Ya lo entregué', 'btn-ver btn-pagar', async (b) => {
          if (!confirm(`¿Ya entregaste ${g.premio} al ID ${g.id_jugador} (${JUEGOS[g.juego] || g.juego})?`)) return;
          b.disabled = true;
          const { error: e } = await cliente.from('ruleta_giros').update({ entregado: new Date().toISOString() }).eq('id_pedido', g.id_pedido);
          if (e) { b.disabled = false; alert('No se pudo guardar.'); return; }
          cargarRuleta();
        }));
        li.append(acciones);
      }
      lista.append(li);
    });
  }
  $('actualizarRuleta').addEventListener('click', cargarRuleta);

  // ---------------------------------------------------------------- revisión: Central One
  const RECARGA_CENTRAL_ONE = new Set(['freefire', 'bloodstrike', 'mobilelegends']);
  const ESTADO_CO = { completed: 'entregado', delivered: 'entregado', failed: 'falló', cancelled: 'cancelado', canceled: 'cancelado',
    refunded: 'reembolsado', confirmed: 'confirmado (en camino)', processing: 'procesando', pending: 'pendiente', partially_completed: 'entregado en parte', partially_delivered: 'entregado en parte' };
  const lineaPedidoCO = (o) => `${o.referencia} · ${ESTADO_CO[o.estado] || o.estado}${o.fallo ? ` (${MOTIVO_ADMIN[o.fallo] || o.fallo})` : ''}`;

  async function verificarRecarga(p, b, salida) {
    b.disabled = true;
    salida.textContent = 'Preguntando a Central One…';
    try {
      const r = await llamarAdmin('revision_verificar', { idPedido: p.id_pedido });
      if (r.status !== 'success') { salida.textContent = r.message || 'No se pudo verificar.'; return; }
      const detalle = r.pedidos.map(lineaPedidoCO).join(' · ');
      if (r.resultado === 'sin_pedido') {
        salida.textContent = '❌ Central One no tiene ningún pedido de esta recarga: nunca se pidió. Usa "Hacer de nuevo".';
      } else if (r.resultado === 'en_camino') {
        salida.textContent = `⏳ Central One la está entregando: ${detalle}. Verifica otra vez en unos minutos.`;
      } else if (r.resultado === 'en_parte') {
        salida.textContent = `⚠️ Central One entregó solo una parte (${r.partes} pedidos): ${detalle}. "Hacer de nuevo" pide solo la parte que falta.`;
      } else if (r.resultado === 'fallida') {
        salida.textContent = `❌ Central One no la entregó: ${detalle}. Si el ID está bien, usa "Hacer de nuevo".`;
      } else {
        salida.textContent = `✅ Central One la ENTREGÓ: ${detalle}.`;
        if (confirm(`Central One entregó la recarga de ${p.paquete} (${p.cuenta || ''}).\n\n${detalle}\n\n¿Marcarla como ENTREGADA?`)) {
          resolver(p.id_pedido, 'entregado', `Verificado en Central One: ${r.pedidos.map((o) => o.referencia).join(', ')}`, null, null);
        }
      }
    } catch (e) {
      salida.textContent = 'No se pudo conectar. Intenta de nuevo.';
    } finally {
      b.disabled = false;
    }
  }

  async function rehacerRecarga(p, b, salida) {
    if (!confirm(`¿Pedir OTRA VEZ a Central One la recarga de ${p.paquete} para ${p.cuenta || 'esta cuenta'}?\n\nAntes se revisa en Central One: si ya está entregada o en camino, no se pide de nuevo. Se gasta saldo de Central One.`)) return;
    b.disabled = true;
    salida.textContent = 'Pidiendo a Central One…';
    try {
      const r = await llamarAdmin('revision_rehacer', { idPedido: p.id_pedido });
      const hechos = (r.hechos || []).filter((h) => h.referencia).map((h) => `${h.referencia}${h.estado ? ` (${ESTADO_CO[h.estado] || h.estado})` : ''}`).join(' · ');
      salida.textContent = r.status === 'success' ? `✅ ${r.message}${hechos ? ` ${hechos}` : ''}` : `❌ ${r.message || 'No se pudo.'}`;
      if (r.status === 'success') setTimeout(cargarRevision, 4000);
    } catch (e) {
      salida.textContent = 'No se pudo conectar. No sabemos si se pidió: usa "Verificar estado" antes de volver a intentar.';
    } finally {
      b.disabled = false;
    }
  }

  function tarjetaRevision(p) {
    const li = el('li', 'pedido revision');
    const cabeza = el('div', 'pedido-cabeza');
    cabeza.append(el('strong', '', `${NOMBRE_JUEGO[p.juego] || p.juego} · ${p.paquete}`), el('span', 'etiqueta etiqueta--' + p.estado, ESTADOS[p.estado] || p.estado));
    li.append(cabeza,
      el('span', '', `${p.cuenta || ''}${p.precio ? ` · ${bs(p.precio)} Bs` : ''}${p.referencia ? ` · ref. …${p.referencia}` : ''}`),
      el('span', '', `${fecha(p.creado)} · ${p.id_pedido}`));
    if (p.motivo_fallo) li.append(el('span', 'motivo-fallo', `Central One: ${MOTIVO_ADMIN[p.motivo_fallo] || p.motivo_fallo}${ACCION_ADMIN[p.motivo_accion] ? ` → ${ACCION_ADMIN[p.motivo_accion]}` : ''}`));
    if (p.estado === 'en_proceso') li.append(el('span', 'motivo-fallo', 'Lleva más de 1 hora en proceso: revisa en Central One si se entregó.'));
    (p.incidencias || []).forEach((i) => li.append(lineaIncidencia(i)));
    if (p.nota_admin) li.append(el('span', 'precio-detalle', `📝 ${p.nota_admin}`));
    li.append(botonesResolver(p, li));
    return li;
  }

  // Problema anotado antes de que el pedido se guardara (p. ej. falló al verificar el pago)
  function tarjetaSuelta(i) {
    const li = el('li', 'pedido revision');
    const cabeza = el('div', 'pedido-cabeza');
    cabeza.append(el('strong', '', `${NOMBRE_JUEGO[i.juego] || i.juego || 'Tienda'} · ${i.paquete || 'sin paquete'}`), el('span', 'etiqueta etiqueta--problema', 'Sin pedido'));
    li.append(cabeza, el('span', '', `ID ${i.id_jugador || '?'}${i.referencia ? ` · ref. ${i.referencia}` : ''} · ${i.id_pedido || ''}`), lineaIncidencia(i));
    const acciones = el('div', 'acciones-cuenta');
    if (i.telefono) acciones.append(enlaceWhatsapp(i.telefono, `Hola, te escribimos de Level Up por tu recarga${i.paquete ? ` de ${i.paquete}` : ''}${i.referencia ? ` (referencia ${i.referencia})` : ''}.`));
    acciones.append(
      boton('✅ Resuelta', 'btn-ver btn-pagar', (b) => resolver('', 'entregado', '', i.id, b)),
      boton('↩️ Devolví el pago', 'btn-ver', (b) => resolver('', 'reembolsado', '', i.id, b)),
      boton('Descartar', 'btn-ver', (b) => { if (confirm('¿Descartar este aviso? No cambia nada más.')) resolver('', 'descartado', '', i.id, b); }));
    li.append(acciones);
    return li;
  }
  $('actualizarRevision').addEventListener('click', cargarRevision);

  // ---------------------------------------------------------------- Pago Móvil que ven los clientes
  // configuracion "pago_movil_cuentas" (privado): { cuentas: [{ nombre, banco, telefono, cedula, aviso, mostrar }], predeterminada }.
  // configuracion "pago_movil" (publico, lo único que leen las tiendas con js/datos-pago.js):
  //   { banco, telefono, cedula (la predeterminada), cuentas: [las que se muestran], predeterminada }.
  // En la tienda el cliente elige a qué banco paga (la predeterminada viene marcada) y ve el aviso de cada
  // cuenta. Las dos se publican en UNA petición. Solo administradores escriben (RLS).
  const CUENTAS_PM = 2;
  // Nota opcional que el cliente ve junto a los bancos (js/datos-pago.js). Reemplazó el 2026-11-15 a la
  // "condición + casilla" (aviso de UBI/Mercantil que ocultaba los datos hasta aceptarlo).
  let cuentasPm = [];
  let predeterminadaPm = 0;
  let notaPm = '';
  async function cargarCuentasPm() {
    const { data, error } = await cliente.from('configuracion').select('clave,valor').in('clave', ['pago_movil', 'pago_movil_cuentas']);
    if (error) { console.error(error); $('cuentasPm').replaceChildren(el('p', 'nota', 'No se pudieron cargar los datos de Pago Móvil.')); return; }
    const de = (clave) => ((data || []).find((f) => f.clave === clave) || {}).valor;
    const publico = de('pago_movil') || {};
    const guardadas = de('pago_movil_cuentas');
    cuentasPm = guardadas && Array.isArray(guardadas.cuentas) ? guardadas.cuentas.slice(0, CUENTAS_PM) : [
      { nombre: 'BDV', banco: publico.banco || '', telefono: publico.telefono || '', cedula: publico.cedula || '' },
    ];
    while (cuentasPm.length < CUENTAS_PM) cuentasPm.push({ nombre: '', banco: '', telefono: '', cedula: '' });
    // Cuentas guardadas antes de que existiera "mostrar" (2026-11-15): visibles
    cuentasPm = cuentasPm.map((c) => ({ ...c, mostrar: c.mostrar !== false && !!c.banco, aviso: c.aviso || '' }));
    notaPm = String((guardadas && guardadas.nota) ?? publico.nota ?? '');
    const igual = (c) => c.banco && c.banco === publico.banco && c.telefono === publico.telefono && c.cedula === publico.cedula;
    predeterminadaPm = Number.isInteger(guardadas && guardadas.predeterminada) ? guardadas.predeterminada : Math.max(0, cuentasPm.findIndex(igual));
    pintarCuentasPm(publico);
  }

  function pintarCuentasPm(publico) {
    const caja = $('cuentasPm');
    caja.replaceChildren();
    const enTienda = Array.isArray(publico.cuentas) ? publico.cuentas.map((c) => c.banco).join(' y ') : publico.banco;
    if (enTienda) caja.append(el('p', 'nota', `Ahora la tienda muestra: ${enTienda}.`));
    const form = el('form', 'formulario');
    form.noValidate = true;
    const lista = el('div', 'cuentas-pm');
    const campo = (texto, nombre, valor, extra) => {
      const label = el('label', 'campo', texto);
      const input = el('input');
      Object.assign(input, { name: nombre, value: valor || '', maxLength: 40, autocomplete: 'off' }, extra);
      label.append(input);
      return label;
    };
    const opcion = (texto, tipo, nombre, marcado) => {
      const label = el('label', 'opcion-pm');
      const input = el('input');
      Object.assign(input, { type: tipo, name: nombre, checked: marcado });
      label.append(input, texto);
      return label;
    };
    cuentasPm.forEach((c, i) => {
      const p = `pm${i}_`;
      const fila = el('fieldset', 'cuenta-pm' + (i === predeterminadaPm && c.mostrar ? ' cuenta-pm--activa' : ''));
      fila.append(el('legend', '', c.nombre || `Cuenta ${i + 1}`));
      const fila1 = el('div', 'dos-campos');
      fila1.append(campo('Nombre (solo lo ves tú)', p + 'nombre', c.nombre, { placeholder: 'Ej. BDV' }),
        campo('Banco (como lo ve el cliente)', p + 'banco', c.banco, { placeholder: 'Ej. Venezuela 0102' }));
      const fila2 = el('div', 'dos-campos');
      fila2.append(campo('Teléfono', p + 'telefono', c.telefono, { inputMode: 'numeric', placeholder: 'Ej. 04141234567' }),
        campo('Cédula', p + 'cedula', c.cedula, { placeholder: 'Ej. 12345678' }));
      const aviso = campo('Aviso de esta cuenta (opcional)', p + 'aviso', c.aviso, { maxLength: 160, placeholder: 'Sale debajo de los botones de banco' });
      const opciones = el('div', 'acciones-cuenta');
      opciones.append(opcion('Mostrar en la tienda', 'checkbox', p + 'mostrar', c.mostrar),
        opcion('Predeterminada (ya viene marcada)', 'radio', 'pm_predeterminada', i === predeterminadaPm));
      fila.append(fila1, fila2, aviso, opciones);
      lista.append(fila);
    });
    // Nota para el cliente: sale junto a los bancos disponibles (vacía = no se muestra nada)
    const nota = el('fieldset', 'cuenta-pm');
    nota.append(el('legend', '', 'Nota para el cliente'),
      campo('Nota (opcional)', 'pm_nota', notaPm, { maxLength: 300, placeholder: 'Ej. Los pagos se verifican en unos minutos.' }),
      el('p', 'nota', 'Se muestra arriba de los datos de pago, en las tiendas y en el perfil. Déjala vacía para no mostrar nada.'));
    const guardar = el('button', 'btn btn--chico', 'Guardar y publicar');
    guardar.type = 'submit';
    form.append(nota, lista, guardar);
    form.addEventListener('submit', (ev) => { ev.preventDefault(); guardarCuentasPm(form, guardar); });
    caja.append(form);
  }

  // Lee y revisa las cuentas del formulario: { cuentas, predeterminada } o { problema }
  function cuentasDelForm(form) {
    const cuentas = [];
    const radios = form.querySelectorAll('input[name="pm_predeterminada"]');
    let predeterminada = -1;
    for (let i = 0; i < cuentasPm.length; i++) {
      const v = (n) => form.elements[`pm${i}_${n}`];
      const c = { nombre: v('nombre').value.trim().slice(0, 30), banco: v('banco').value.trim().replace(/\s+/g, ' '),
        telefono: v('telefono').value.replace(/\D/g, ''), cedula: v('cedula').value.replace(/[^\dVEve]/g, '').toUpperCase(),
        aviso: v('aviso').value.trim().replace(/\s+/g, ' ').slice(0, 160), mostrar: v('mostrar').checked };
      if (c.telefono.startsWith('58')) c.telefono = c.telefono.slice(2);
      if (c.telefono && !c.telefono.startsWith('0')) c.telefono = '0' + c.telefono;
      const quien = c.nombre || `Cuenta ${i + 1}`;
      const vacia = !c.banco && !c.telefono && !c.cedula;
      if (c.mostrar || !vacia) {
        if (c.banco.length < 3) return { problema: `${quien}: escribe el banco, por ejemplo "Venezuela 0102".` };
        if (!/^04(12|14|16|22|24|26)\d{7}$/.test(c.telefono)) return { problema: `${quien}: el teléfono debe ser un celular, por ejemplo 04141234567.` };
        if (!/^[VE]?\d{6,9}$/.test(c.cedula)) return { problema: `${quien}: la cédula, solo números (por ejemplo 12345678).` };
      }
      if (radios[i] && radios[i].checked) predeterminada = i;
      cuentas.push(c);
    }
    const nota = String(form.elements.pm_nota.value || '').trim().replace(/\s+/g, ' ').slice(0, 300);
    if (!cuentas.some((c) => c.mostrar)) return { problema: 'Deja al menos una cuenta con "Mostrar en la tienda".' };
    if (predeterminada < 0 || !cuentas[predeterminada].mostrar) return { problema: 'La predeterminada también tiene que estar en "Mostrar en la tienda".' };
    return { cuentas, predeterminada, nota };
  }

  async function guardarCuentasPm(form, b) {
    const msg = $('mensajePm');
    const { cuentas, predeterminada, nota, problema } = cuentasDelForm(form);
    if (problema) { msg.textContent = problema; return; }
    // En la tienda la predeterminada va primero
    const p = cuentas[predeterminada];
    const visibles = [p, ...cuentas.filter((c) => c.mostrar && c !== p)];
    const publicas = visibles.map(({ banco, telefono, cedula, aviso }) => ({ banco, telefono, cedula, ...(aviso && { aviso }) }));
    const resumen = visibles.map((c) => `• ${c.banco} · ${c.telefono} · C.I. ${c.cedula}${c === p ? '  ← predeterminada' : ''}`).join('\n');
    if (!confirm(`¿Publicar en la tienda?\n\n${resumen}${visibles.length > 1 ? '\n\nEl cliente elige a cuál paga; la predeterminada ya viene marcada.' : ''}`)) return;
    const ahora = new Date().toISOString();
    const filas = [
      { clave: 'pago_movil_cuentas', valor: { cuentas, predeterminada, nota }, publico: false, actualizado: ahora },
      { clave: 'pago_movil', valor: { banco: p.banco, telefono: p.telefono, cedula: p.cedula, cuentas: publicas, predeterminada: visibles.indexOf(p), ...(nota && { nota }) }, publico: true, actualizado: ahora },
    ];
    b.disabled = true;
    try {
      const { error } = await cliente.from('configuracion').upsert(filas, { onConflict: 'clave' });
      if (error) throw error;
      msg.textContent = '✅ Publicado: los clientes lo ven al abrir o recargar la tienda.';
      await cargarCuentasPm();
    } catch (e) {
      console.error(e);
      msg.textContent = 'No se pudo guardar. Intenta de nuevo.';
    } finally {
      b.disabled = false;
    }
  }

  // ---------------------------------------------------------------- pagos (supabase/pagos.sql)
  const ORIGEN_PAGO = { pago_movil: 'Pago móvil', bdv: 'BDV a BDV', transferencia: 'Transferencia', manual: 'Agregado a mano', binance_usdt: 'Binance USDT', otro: 'Otro' };
  const ESTADO_PAGO = { verificado: ['Libre', 'etiqueta--completado'], en_proceso: ['En proceso', 'etiqueta--en_proceso'],
    usado: ['Usado', 'etiqueta--reembolsado'], por_completar: ['Por completar', 'etiqueta--incompleto'], vencido: ['Vencido', 'etiqueta--problema'] };
  let pagos = [];
  let pedidosDePagos = {};   // id_pedido -> { juego, paquete, cuenta, estado }
  const COLUMNAS_PAGO = 'referencia,monto,monto_texto,remitente,origen,recibido,estado,id_pedido,juego,tomado,usado,nota';
  // ---------------------------------------------------------------- pagos verificados a mano
  // Interruptor (configuracion "pagos_manual", privado) y la lista de pagos_solicitudes pendientes
  // (supabase/pagos-manual.sql). Aprobar y rechazar pasan por Vercel (api/_lib/pagos-manual.js).
  async function cargarPagosManual() {
    const { data } = await cliente.from('configuracion').select('valor').eq('clave', 'pagos_manual').maybeSingle();
    // Encendido siempre, salvo que se apague aquí (valor false)
    const activo = !(data && data.valor === false);
    $('pagosManualActivo').checked = activo;
    $('mensajePagosManual').textContent = activo
      ? '🖐️ Encendido: las referencias que no lleguen van a la pestaña Revisar pagos.'
      : 'Apagado: una referencia que no llegó se rechaza como siempre ("Referencia no encontrada").';
  }
  $('pagosManualActivo').addEventListener('change', async (ev) => {
    const activar = ev.target.checked;
    const texto = activar
      ? '¿Encender "Revisar pagos"?\n\nSi un cliente escribe una referencia que no llegó, verá "Estamos verificando tu pago" y el pedido va a la pestaña Revisar pagos. Tú sueltas los diamantes o lo rechazas con el motivo.'
      : '¿Apagar "Revisar pagos"?\n\nLas referencias que no lleguen se rechazan otra vez como "no encontrada". Las que ya están en la lista siguen ahí.';
    if (!confirm(texto)) { cargarPagosManual(); return; }
    ev.target.disabled = true;
    const { error } = await cliente.from('configuracion').upsert({ clave: 'pagos_manual', valor: activar, publico: false, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
    ev.target.disabled = false;
    if (error) { console.error(error); alert('No se pudo guardar. Intenta de nuevo.'); }
    cargarPagosManual();
  });

  const TITULO_PANEL = document.title;
  // Rechazados de los últimos 7 días (esas referencias ya no se pueden volver a mandar: _lib/pagos-manual.js)
  // Rechazados de los últimos 7 días (esas referencias ya no se pueden volver a mandar: _lib/pagos-manual.js).
  // Buscador (#buscarRechazado): últimos dígitos de la referencia, ID, paquete o juego; filtra al escribir.
  let rechazados = [];
  async function cargarRechazados() {
    const desde = new Date(Date.now() - 7 * 864e5).toISOString();
    const { data, error } = await cliente.from('pagos_solicitudes').select('id,ultimos5,juego,paquete,id_jugador,telefono,monto,nota,resuelto,usuario')
      .eq('estado', 'rechazado').gt('resuelto', desde).order('resuelto', { ascending: false }).limit(300);
    if (error) { $('listaRechazados').replaceChildren(el('li', 'vacio', 'No se pudieron cargar los rechazados.')); return; }
    rechazados = data || [];
    // Si se está deshaciendo uno (botón apagado o pidiendo datos), no se repinta la lista
    if ($('listaRechazados').querySelector('button:disabled')) return;
    pintarRechazados();
  }
  function pintarRechazados() {
    const lista = $('listaRechazados');
    const texto = $('buscarRechazado').value.trim().toLowerCase();
    const digitos = texto.replace(/\D/g, '');
    const filas = !texto ? rechazados : rechazados.filter((s) => {
      const todo = [s.ultimos5, s.id_jugador, s.paquete, JUEGOS[s.juego] || s.juego, s.telefono].join(' ').toLowerCase();
      // Con números: también vale escribir la referencia completa (se compara por sus últimos 6)
      return todo.includes(texto) || (digitos.length >= 6 && s.ultimos5 === digitos.slice(-6));
    });
    $('cuentaRechazados').textContent = texto ? `${filas.length} de ${rechazados.length}` : `${rechazados.length} rechazados`;
    // Resumen de repetidos: cuentas e IDs con demasiados rechazos (2 o más esta semana). Si ya visitaste la
    // pestaña Cuentas en esta sesión, la cuenta sale con su nombre o correo; si no, con su identificador.
    {
      const resumen = $('resumenRechazados');
      const porId = new Map(), porCuenta = new Map();
      for (const s of rechazados) {
        const id = String(s.id_jugador || '').trim().toLowerCase();
        if (id) porId.set(id, (porId.get(id) || 0) + 1);
        if (s.usuario) porCuenta.set(String(s.usuario), (porCuenta.get(String(s.usuario)) || 0) + 1);
      }
      const nombreDe = (uuid) => {
        const c = cuentas.find((x) => String(x.id) === uuid);
        return c && (c.nombre || c.correo) ? (c.nombre || c.correo) : `cuenta …${uuid.slice(0, 8)}`;
      };
      const ids = [...porId.entries()].filter(([, n]) => n >= 2).sort((a, z) => z[1] - a[1]);
      const repetidas = [...porCuenta.entries()].filter(([, n]) => n >= 2).sort((a, z) => z[1] - a[1]);
      resumen.textContent = !ids.length && !repetidas.length
        ? 'Nadie repetido: cada rechazo de esta semana fue de una cuenta o ID distinto.'
        : [repetidas.length ? `👥 Cuentas con 2 o más rechazos: ${repetidas.map(([u, n]) => `${nombreDe(u)} (${n})`).join(', ')}` : '',
           ids.length ? `🎮 IDs con 2 o más rechazos: ${ids.map(([i, n]) => `${i} (${n})`).join(', ')}` : '']
          .filter(Boolean).join(' · ');
    }
    lista.replaceChildren();
    if (!filas.length) { lista.append(el('li', 'vacio', texto ? 'Ninguno coincide con la búsqueda.' : 'No has rechazado ninguno estos días.')); return; }
    filas.forEach((s) => {
      const li = el('li', 'pedido');
      const cabeza = el('div', 'pedido-cabeza');
      cabeza.append(el('strong', '', `…${s.ultimos5} · ${JUEGOS[s.juego] || s.juego}${s.paquete ? ' · ' + s.paquete : ''}`), el('span', 'etiqueta etiqueta--problema', 'Rechazado'));
      li.append(cabeza, el('span', '', `${s.id_jugador ? 'ID ' + s.id_jugador + ' · ' : ''}${Number(s.monto) > 0 ? bs(s.monto) + ' Bs · ' : ''}${fecha(s.resuelto)}`));
      if (s.nota) li.append(el('span', 'precio-detalle', `Motivo: ${s.nota}`));
      const salida = el('p', 'mensaje-form');
      salida.setAttribute('role', 'status');
      const acciones = el('div', 'acciones-cuenta');
      acciones.append(boton('↩️ Me equivoqué', 'btn-ver btn-pagar', (b) => deshacerRechazo(s, b, salida)));
      li.append(acciones, salida);
      lista.append(li);
    });
  }
  $('buscarRechazado').addEventListener('input', pintarRechazados);


  // "Me equivoqué": con los datos guardados vuelve a Revisar pagos; sin ellos (rechazos viejos) suelta la
  // recarga directo en Central One y pide antes el monto (api/_lib/pagos-manual.js → deshacerRechazo)
  async function deshacerRechazo(s, b, salida, extra) {
    if (!extra && !confirm(`¿Deshacer el rechazo del pago …${s.ultimos5} (${JUEGOS[s.juego] || s.juego}${s.paquete ? ', ' + s.paquete : ''}${s.id_jugador ? ', ID ' + s.id_jugador : ''})?

Hazlo solo si el pago SÍ está en tu banco.`)) return;
    b.disabled = true;
    salida.textContent = extra ? '⏳ Soltando la recarga…' : '⏳ Revisando…';
    try {
      const r = await llamarAdmin('solicitud_resolver', { id: s.id, accion: 'deshacer', ...(extra || {}) }, '/api/recargar');
      if (r.status === 'success') {
        alert(r.recarga || 'Listo.');
        cargarPorAprobar().catch(() => {});
        cargarPedidos();
        return;
      }
      if (r.pide === 'monto' && !extra) {
        const monto = prompt(`Este rechazo es de antes y la recarga se suelta directo.

Monto que llegó (Bs) del pago …${s.ultimos5}:`, r.monto ? bs(r.monto) : '');
        if (monto === null || !monto.trim()) { salida.textContent = ''; b.disabled = false; return; }
        const referencia = prompt(`Referencia completa del banco (opcional, termina en ${s.ultimos5}). Déjala vacía si no la tienes:`, '') || '';
        b.disabled = false;
        return deshacerRechazo(s, b, salida, { monto, referencia });
      }
      salida.textContent = '❌ ' + (r.message || 'No se pudo.');
      b.disabled = false;
    } catch (e) {
      salida.textContent = 'No se pudo conectar. Intenta de nuevo.';
      b.disabled = false;
    }
  }

  async function cargarPorAprobar() {
    cargarRechazados().catch(() => {});
    const lista = $('listaPorAprobar');
    const { data, error } = await cliente.from('pagos_solicitudes').select('id,ultimos5,juego,monto,id_jugador,paquete,telefono,creado')
      // Priorizar solicitudes que siguen dentro del plazo de 3 días; no ocultar las vigentes.
      .eq('estado', 'pendiente').order('creado', { ascending: false }).limit(100);
    if (error) {
      // Sin la tabla (falta correr supabase/pagos-manual.sql) no se molesta en ninguna otra parte
      lista.replaceChildren(el('li', 'vacio', 'Todavía no está instalado: corre supabase/pagos-manual.sql en Supabase.'));
      $('contadorPagos').hidden = true;
      return;
    }
    const n = (data || []).length;
    $('contadorPagos').hidden = n === 0;
    $('contadorPagos').textContent = n;
    document.title = n ? `(${n}) ${TITULO_PANEL}` : TITULO_PANEL;
    // Si el administrador está escribiendo en una fila, no se repinta la lista (perdería lo escrito)
    if (lista.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    lista.replaceChildren();
    if (!n) { lista.append(el('li', 'vacio', '✅ No hay pagos por revisar.')); return; }
    // Varios pedidos con los mismos 6 dígitos: en el banco tiene que haber un pago por CADA uno
    const repetidas = {};
    data.forEach((s) => { repetidas[s.ultimos5] = (repetidas[s.ultimos5] || 0) + 1; });
    // Pedidos de estas solicitudes que YA fueron entregados: soltar la solicitud los entregaría dos veces,
    // así que esas filas solo se pueden rechazar (el servidor también lo bloquea, esto es el aviso temprano).
    let entregados = {};
    try {
      const idsPropios = [...new Set(data.map((s) => s.id_pedido).filter(Boolean))];
      if (idsPropios.length) {
        const { data: filasEntregadas } = await cliente.from('recargas')
          .select('id_pedido,estado,paquete,cuenta,creado').in('id_pedido', idsPropios).in('estado', ['completado', 'en_proceso']);
        (filasEntregadas || []).forEach((r) => { entregados[r.id_pedido] ||= r; });
      }
    } catch (e) { /* sin esto, el servidor igual bloquea al soltar */ }
    // ¿Ya llegó por la macro (últimos 3 días) un pago que termina igual? (la notificación llegó tarde)
    const llegados = {};
    try {
      const actuales = data.filter((s) => pagoDentroDe3Dias(s.creado));
      const finales = [...new Set(actuales.map((s) => s.ultimos5))].filter((u) => /^\d{6}$/.test(u));
      if (finales.length) {
        const [{ data: pagosIguales }, { data: usadosArchivados }] = await Promise.all([
          cliente.from('pagos').select('referencia,monto,estado,recibido,origen')
            .or(finales.map((u) => `referencia.like.*${u}`).join(','))
            .gte('recibido', new Date(Date.now() - 3 * 864e5).toISOString()).order('recibido', { ascending: false }),
          cliente.rpc('admin_pagos_usados_por_ultimos5', { p_ultimos5: finales }),
        ]);
        (pagosIguales || []).forEach((p) => { (llegados[p.referencia.slice(-6)] ||= []).push(p); });
        const referenciasVistas = new Set((pagosIguales || []).map((p) => p.referencia));
        (usadosArchivados || []).forEach((p) => {
          if (referenciasVistas.has(p.referencia)) return;
          const cinco = String(p.referencia || '').slice(-6);
          if (!finales.includes(cinco)) return;
          (llegados[cinco] ||= []).push({ ...p, monto: 0, estado: 'usado', recibido: p.usado, archivado: true });
          referenciasVistas.add(p.referencia);
        });
        // Detalle de los pagos usados: monto, cuándo y a qué pedido se entregó (para decidir si soltar o no).
        // pagos_usados solo guarda referencia+usado; el resto sale de pagos y recargas por referencia/id_pedido.
        const refsUsadas = [...new Set(Object.values(llegados).flat().filter((p) => p.estado === 'usado').map((p) => p.referencia))];
        if (refsUsadas.length) {
          const { data: filasPagos } = await cliente.from('pagos')
            .select('referencia,monto,recibido,id_pedido,juego').in('referencia', refsUsadas);
          const porReferencia = {};
          (filasPagos || []).forEach((f) => { porReferencia[f.referencia] = f; });
          const idsPedidos = [...new Set((filasPagos || []).map((f) => f.id_pedido).filter(Boolean))];
          const porPedido = {};
          if (idsPedidos.length) {
            const { data: filasRecargas } = await cliente.from('recargas')
              .select('id_pedido,juego,paquete,cuenta,estado,creado').in('id_pedido', idsPedidos).order('creado', { ascending: false });
            (filasRecargas || []).forEach((r) => { porPedido[r.id_pedido] ||= r; });
          }
          Object.values(llegados).flat().forEach((p) => {
            if (p.estado !== 'usado') return;
            const f = porReferencia[p.referencia];
            if (f) {
              if (!Number(p.monto)) p.monto = Number(f.monto) || 0;
              p.recibido = p.recibido || f.recibido;
              p.id_pedido = f.id_pedido;
              p.juego = p.juego || f.juego;
            }
            const r = p.id_pedido ? porPedido[p.id_pedido] : null;
            if (r) p.pedido = { juego: r.juego, paquete: r.paquete, cuenta: r.cuenta, estado: r.estado, creado: r.creado };
          });
        }
      }
    } catch (e) { /* sin esto, la fila sale como siempre */ }
    data.forEach((s) => lista.append(filaPorAprobar(s, repetidas[s.ultimos5], llegados[s.ultimos5] || [], entregados[s.id_pedido] || null)));
  }

  // Tarjeta con el detalle de un pago ya usado: referencia completa, monto, día y hora en que se usó
  // y el pedido al que se entregó (juego, paquete, cuenta). Sirve para decidir si soltar o rechazar.
  function detalleUsado(p, titulo) {
    const caja = el('div', 'usado-detalle');
    caja.append(el('span', 'motivo-fallo', titulo));
    caja.append(el('span', 'usado-dato', `Referencia usada: ${p.referencia}${Number(p.monto) ? ` · Monto: ${bs(p.monto)} Bs` : ' · Monto: sin dato'}`));
    const cuando = p.usado || p.recibido;
    caja.append(el('span', 'usado-dato', `Se usó: ${cuando ? fecha(cuando) : 'sin fecha'}`));
    if (p.pedido) {
      const j = JUEGOS[p.pedido.juego] || p.pedido.juego || '';
      caja.append(el('span', 'usado-dato', `Pedido asociado: ${j}${p.pedido.paquete ? ' · ' + p.pedido.paquete : ''}${p.pedido.cuenta ? ' · ' + p.pedido.cuenta : ''} (${p.pedido.estado})${p.pedido.creado ? ' · ' + fecha(p.pedido.creado) : ''}`));
    } else if (p.id_pedido) {
      caja.append(el('span', 'usado-dato', `Pedido asociado: ${p.id_pedido} (búscalo en Pedidos)`));
    }
    caja.append(el('span', 'usado-dato', 'Si de verdad es OTRO pago: escribe abajo su referencia completa del banco (distinta a la usada) y toca Soltar.'));
    return caja;
  }

  function filaPorAprobar(s, iguales = 1, llegados = [], entregado = null) {
    const li = el('li', 'pedido');
    const vigente = pagoDentroDe3Dias(s.creado);
    const cabeza = el('div', 'pedido-cabeza');
    cabeza.append(el('strong', '', `${JUEGOS[s.juego] || s.juego}${s.paquete ? ' · ' + s.paquete : ''}`), el('span', 'etiqueta etiqueta--en_revision', `Llegó ${horaVe(s.creado)}`));
    const datos = el('span', '');
    datos.append('Termina en ', el('strong', 'codigo-nombre', s.ultimos5), s.id_jugador ? ` · ID ${s.id_jugador}` : '');
    li.append(cabeza, datos);
    if (!vigente) li.append(el('span', 'motivo-fallo', 'Esta solicitud pasó el plazo de 3 días. Recházala o atiéndela por soporte.'));
    if (iguales > 1) li.append(el('span', 'motivo-fallo', `⚠️ Hay ${iguales} pedidos con …${s.ultimos5}: en tu banco debe haber un pago por cada uno. Revisa ID y monto, y escribe la referencia completa.`));
    if (Number(s.monto) > 0) li.append(el('span', 'por-aprobar-monto', `Debe llegar: ${bs(s.monto)} Bs`));
    // El pedido de esta solicitud ya se entregó (el pago llegó por otro camino): soltarla repetiría la entrega.
    if (entregado) li.append(el('span', 'motivo-fallo', `🚫 Este pedido YA FUE ENTREGADO: ${entregado.paquete || 'recarga'}${entregado.cuenta ? ' · ' + entregado.cuenta : ''} (${entregado.estado})${entregado.creado ? ' · ' + fecha(entregado.creado) : ''}. Soltar esta solicitud lo entregaría dos veces: recházala.`));
    const campos = el('div', 'aprobar-campos');
    let ref = null;
    let monto = null;
    if (vigente && !entregado) {
      ref = el('input');
      ref.type = 'text'; ref.inputMode = 'numeric'; ref.maxLength = 30; ref.autocomplete = 'off';
      ref.placeholder = `Referencia completa (opcional, …${s.ultimos5})`;
      ref.setAttribute('aria-label', `Referencia completa del pago que termina en ${s.ultimos5} (opcional)`);
      monto = el('input');
      monto.type = 'text'; monto.inputMode = 'decimal'; monto.maxLength = 20; monto.autocomplete = 'off';
      monto.placeholder = 'Monto que llegó (Bs)';
      monto.setAttribute('aria-label', 'Monto que llegó en Bs');
      if (Number(s.monto) > 0) monto.value = bs(s.monto);
      campos.append(ref, monto);
    }
    // La notificación llegó después: si hay un pago LIBRE que termina igual, se rellena su referencia y monto
    // (al soltar se usa ESE pago, no se guarda otro). Si ya se usó, se muestra el detalle completo:
    // monto, cuándo se usó y a qué pedido se entregó, para decidir si soltar o rechazar.
    const libre = vigente ? llegados.find((p) => p.estado === 'verificado' && pagoDentroDe3Dias(p.recibido)) : null;
    const usados = llegados.filter((p) => p.estado === 'usado');
    if (libre) {
      ref.value = libre.referencia;
      monto.value = bs(libre.monto);
      li.append(el('span', 'codigo-pago', `✅ Ya llegó por la macro: ${libre.referencia} · ${bs(libre.monto)} Bs · ${fecha(libre.recibido)}. Revisa que sea el mismo monto y toca Soltar: se usa ese pago.`));
      usados.forEach((p) => li.append(detalleUsado(p, '⚠️ Además hay otro pago con los mismos últimos 6 dígitos que YA SE USÓ:')));
    } else if (usados.length) {
      li.append(detalleUsado(usados[0], `❌ Ya se usó un pago que termina en ${s.ultimos5}. No lo sueltes sin verificar: el cliente quizás ya recargó con él.`));
      if (usados.length > 1) li.append(el('span', 'motivo-fallo', `⚠️ Hay ${usados.length} pagos usados con estos dígitos; se muestra el más reciente.`));
    } else if (llegados.length) {
      const p = llegados[0];
      li.append(el('span', 'motivo-fallo', `⚠️ Ya llegó un pago que termina en ${s.ultimos5} (${p.referencia} · ${bs(p.monto)} Bs) y está "${p.estado}": quizás el cliente ya recargó con él. Revisa en Pedidos antes de soltar; si es otro pago, escribe su referencia completa.`));
    }
    const salida = el('p', 'mensaje-form');
    salida.setAttribute('role', 'status');
    const acciones = el('div', 'acciones-cuenta');
    if (s.telefono) acciones.append(enlaceWhatsapp(s.telefono, `Hola, te escribimos de Level Up por tu pago con referencia terminada en ${s.ultimos5}.`));
    // Free Fire y Mobile Legends dan diamantes; los demás juegos, su recarga
    const soltar = ['freefire', 'mobilelegends'].includes(s.juego) ? '✅ Soltar diamantes' : '✅ Soltar recarga';
    const soloUsados = usados.length > 0 && !libre;
    if (vigente && !entregado) acciones.append(
      boton(soloUsados ? '✅ Soltar de todos modos' : soltar, 'btn-ver btn-pagar', (b) => resolverSolicitud(s, 'aprobar', b, salida, ref.value, monto.value, false, soloUsados)),
    );
    acciones.append(boton('❌ Rechazar', 'btn-ver btn-ver--peligro', (b) => resolverSolicitud(s, 'rechazar', b, salida)));
    if (vigente && !entregado) li.append(campos);
    li.append(acciones, salida);
    return li;
  }

  const MOTIVO_RECHAZO = 'No encontramos tu pago en nuestro banco. Revisa la referencia y el monto, o escríbenos por WhatsApp con tu comprobante.';
  async function resolverSolicitud(s, accion, b, salida, referencia, monto, distinto = false, requiereRef = false) {
    let nota = '';
    if (accion === 'aprobar' && distinto) {
      // Ya confirmó en el aviso de "otro formato": no se vuelve a preguntar
    } else if (accion === 'aprobar') {
      const ref = String(referencia || '').replace(/\D/g, '');
      if (requiereRef && !ref) { salida.textContent = 'Este sufijo ya se usó en otro pago: escribe la referencia completa del banco (distinta a la usada) para poder soltarlo.'; return; }
      if (ref && ref.length < 6) { salida.textContent = 'La referencia completa debe tener al menos 6 números (o déjala vacía).'; return; }
      if (ref && !ref.endsWith(s.ultimos5)) { salida.textContent = `La referencia debe terminar en ${s.ultimos5} (lo que escribió el cliente).`; return; }
      if (!String(monto || '').trim()) { salida.textContent = 'Escribe el monto que llegó.'; return; }
      if (!confirm(`¿SOLTAR la recarga del pago …${s.ultimos5} por ${monto} Bs?\n\n${JUEGOS[s.juego] || s.juego}${s.paquete ? ', ' + s.paquete : ''}${s.id_jugador ? ', ID ' + s.id_jugador : ''}. Se hace en este momento.${requiereRef ? '\n\n⚠️ ESTE SUFIJO YA SE USÓ EN OTRO PAGO: confirmas que la referencia escrita es de un pago DISTINTO.' : ''}${ref ? '' : '\n\nSin la referencia completa: si después llega la notificación de ese pago, queda anotado como ya usado.'}`)) return;
    } else {
      const escrito = prompt(`Motivo del rechazo del pago …${s.ultimos5} (lo verá el cliente):`, MOTIVO_RECHAZO);
      if (escrito === null) return;
      nota = escrito.trim();
      if (nota.length < 5) { salida.textContent = 'Escribe el motivo del rechazo (lo verá el cliente).'; return; }
    }
    b.disabled = true;
    if (accion === 'aprobar') salida.textContent = '⏳ Soltando la recarga… (puede tardar hasta un minuto)';
    try {
      // Va por /api/recargar: al soltar se hace la recarga, que necesita su tiempo (api/_lib/pagos-manual.js)
      const r = await llamarAdmin('solicitud_resolver', accion === 'aprobar' ? { id: s.id, accion, referencia, monto, ...(distinto && { distinto: true }) } : { id: s.id, accion, nota }, '/api/recargar');
      // La macro ya trajo ese pago con OTRO formato de referencia (p. ej. 12 y 13 dígitos): se usa el de la macro
      if (r.llego && !distinto) {
        b.disabled = false;
        salida.textContent = '';
        if (confirm(`Ya llegó por la macro el pago ${r.llego.referencia} por ${bs(r.llego.monto)} Bs ("${r.llego.estado}"), que termina igual.\n\n¿Es el MISMO pago? Aceptar = usar ${r.llego.referencia}.`)) {
          if (r.llego.estado !== 'verificado') { salida.textContent = `❌ Ese pago ya está "${r.llego.estado}": el cliente quizás ya recargó con él. Revisa en Pedidos.`; return; }
          return resolverSolicitud(s, accion, b, salida, r.llego.referencia, monto, true);
        }
        if (confirm('¿Seguro que es OTRO pago distinto (no el mismo con otro formato)?\n\nSi es el mismo y lo sueltas igual, el cliente podría recargar dos veces.')) {
          return resolverSolicitud(s, accion, b, salida, referencia, monto, true);
        }
        return;
      }
      if (r.status !== 'success') { salida.textContent = '❌ ' + (r.message || 'No se pudo guardar.'); b.disabled = false; return; }
      if (accion === 'aprobar') alert(`Recarga soltada.\n\n${r.recarga || ''}${r.aviso ? '\n\n' + r.aviso : ''}`);
      if (document.activeElement) document.activeElement.blur();
      cargarPorAprobar();
      cargarPedidos();
      if (accion === 'aprobar') cargarPagos();
    } catch (e) {
      salida.textContent = 'No se pudo conectar. Intenta de nuevo.';
      b.disabled = false;
    }
  }
  $('actualizarPorAprobar').addEventListener('click', () => cargarPorAprobar().catch(() => {}));
  // Cada 10 s con la página visible (también con otra pestaña del panel abierta: el contador avisa)
  setInterval(() => { if (cliente && !$('panel').hidden && document.visibilityState === 'visible') cargarPorAprobar().catch(() => {}); }, 10000);

  async function cargarPagos() {
    const desde = desdePeriodo($('periodoPagos').value);
    let data;
    try {
      data = await leerTodo(() => {
        let q = cliente.from('pagos').select(COLUMNAS_PAGO).order('recibido', { ascending: false });
        if (desde) q = q.gte('recibido', desde.toISOString());
        return q;
      });
    } catch (error) {
      console.error(error);
      $('listaPagos').replaceChildren(el('li', 'vacio', 'No se pudieron cargar los pagos.'));
      return;
    }
    pagos = data;
    await cargarPedidosDePagos(pagos);
    $('kpiPagos').textContent = pagos.length;
    $('kpiPagosBs').textContent = bs(pagos.reduce((s, p) => s + Number(p.monto || 0), 0));
    $('kpiPagosPm').textContent = pagos.filter((p) => p.origen === 'pago_movil').length;
    $('kpiPagosTr').textContent = pagos.filter((p) => p.origen !== 'pago_movil').length;
    pintarPagos();
  }
  // Juego, paquete y cuenta del pedido que usó cada pago
  async function cargarPedidosDePagos(lista) {
    const ids = [...new Set(lista.map((p) => p.id_pedido).filter((id) => id && !pedidosDePagos[id]))];
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await cliente.from('recargas').select('id_pedido,juego,paquete,cuenta,estado').in('id_pedido', ids.slice(i, i + 200));
      (data || []).forEach((r) => { pedidosDePagos[r.id_pedido] = r; });
    }
  }
  // Buscar en TODOS los pagos guardados (no solo el periodo): por referencia o sus últimos 6
  let buscando = 0;
  async function buscarPagosServidor(texto) {
    const digitos = texto.replace(/\D/g, '');
    if (digitos.length < 4) return;
    const turno = ++buscando;
    const [{ data }, borrados] = await Promise.all([
      cliente.from('pagos').select(COLUMNAS_PAGO).like('referencia', `%${digitos}%`).order('recibido', { ascending: false }).limit(50),
      usadosBorrados(digitos),
    ]);
    if (turno !== buscando || !data) return;
    const vistos = new Set(pagos.map((p) => p.referencia));
    data.forEach((p) => { if (!vistos.has(p.referencia)) { pagos.push(p); vistos.add(p.referencia); } });
    borrados.forEach((p) => { if (!vistos.has(p.referencia)) pagos.push(p); });
    await cargarPedidosDePagos(data);
    pintarPagos();
  }

  // Pagos usados archivados antes del cambio de retención (las huellas nuevas ya no caducan).
  async function usadosBorrados(digitos) {
    const { data, error } = await cliente.rpc('admin_pagos_usados_buscar', { p_digitos: digitos });
    if (error) { console.error(error); return []; }
    return (data || []).map((u) => ({ referencia: u.referencia, usado: u.usado, estado: 'borrado', borrado: true }));
  }

  function pintarPagos() {
    const texto = $('buscarPago').value.replace(/\s/g, '').toLowerCase();
    const lista = $('listaPagos');
    lista.replaceChildren();
    const visibles = pagos.filter((p) => !texto || `${p.referencia} ${p.monto} ${p.monto_texto || ''} ${p.remitente || ''}`.toLowerCase().includes(texto));
    if (!visibles.length) { lista.append(el('li', 'vacio', pagos.length ? 'Ningún pago con esa búsqueda.' : 'Todavía no llega ningún pago a Supabase en este periodo.')); return; }
    // Buscando con pocos resultados: se abren solos
    const abrir = !!texto && visibles.length <= 3;
    const trozo = document.createDocumentFragment();
    visibles.forEach((p) => {
      if (p.borrado) {
        const { li, cuerpo } = filaCompacta({ clave: 'pago:' + p.referencia, hora: horaCorta(p.usado), titulo: `ref. …${p.referencia.slice(-6)}`,
          etiqueta: 'Usado (borrado)', claseEtiqueta: 'etiqueta--problema', abrir });
        cuerpo.append(el('span', '', `Referencia ${p.referencia}`),
          el('span', '', `Se usó el ${fecha(p.usado)}. Su referencia quedó archivada y no puede volver a usarse ni agregarse a mano.`));
        trozo.append(li);
        return;
      }
      const [estado, clase] = ESTADO_PAGO[p.estado] || [p.estado, ''];
      const { li, cuerpo } = filaCompacta({ clave: 'pago:' + p.referencia, hora: horaCorta(p.recibido),
        titulo: `ref. …${p.referencia.slice(-6)}${p.remitente ? ` · ${p.remitente}` : ''}`, monto: `${bs(p.monto)} Bs`,
        etiqueta: estado, claseEtiqueta: clase, abrir });
      cuerpo.append(el('span', '', `Referencia ${p.referencia} · ${bs(p.monto)} Bs`),
        el('span', '', `Llegó ${fecha(p.recibido)} · ${ORIGEN_PAGO[p.origen] || p.origen}${p.remitente ? ` · ${p.remitente}` : ''}`));
      if (p.monto_texto) cuerpo.append(el('span', '', `Monto original recibido: ${p.monto_texto}`));
      if (p.monto_texto) cuerpo.append(el('span', '', `Monto original recibido: ${p.monto_texto}`));
      if (p.tomado) cuerpo.append(el('span', '', `Apartado ${fecha(p.tomado)}${p.usado ? ` · usado ${fecha(p.usado)}` : ''}${p.juego ? ` · ${JUEGOS[p.juego] || p.juego}` : ''}`));
      else if (p.usado) cuerpo.append(el('span', '', `Usado ${fecha(p.usado)}`));
      if (p.id_pedido) {
        const ped = pedidosDePagos[p.id_pedido];
        cuerpo.append(el('span', 'precio-detalle', ped
          ? `Pedido: ${JUEGOS[ped.juego] || ped.juego} · ${ped.paquete} · ${ped.cuenta} · ${ESTADOS[ped.estado] || ped.estado}`
          : `Pedido ${p.id_pedido}`));
      }
      if (p.nota) cuerpo.append(el('span', 'precio-detalle', `📝 ${p.nota}`));
      const acciones = el('div', 'acciones-cuenta');
      if (p.estado !== 'usado') {
        acciones.append(boton('✔️ Marcar usado', 'btn-ver', (b) => cambiarEstadoPago(p, 'usado', b)));
      }
      if (p.estado === 'en_proceso' || p.estado === 'por_completar') {
        acciones.append(boton('↩️ Liberar', 'btn-ver', (b) => cambiarEstadoPago(p, 'verificado', b)));
      }
      if (acciones.childNodes.length) cuerpo.append(acciones);
      trozo.append(li);
    });
    lista.append(trozo);
  }
  async function cambiarEstadoPago(p, estado, b) {
    const texto = estado === 'usado'
      ? `¿Marcar como USADO el pago ${p.referencia} (${bs(p.monto)} Bs)?\n\nYa nadie podrá usarlo en la tienda. Úsalo para un pago que ya gastaste a mano, por ejemplo una recarga por WhatsApp.`
      : `¿LIBERAR el pago ${p.referencia} (${bs(p.monto)} Bs)?\n\nVuelve a estar libre y el cliente lo puede usar otra vez con sus últimos 6 dígitos.`;
    if (!confirm(texto)) return;
    b.disabled = true;
    try {
      const r = await llamarAdmin('pago_estado', { referencia: p.referencia, estado });
      if (r.status !== 'success') { alert(r.message || 'No se pudo cambiar.'); b.disabled = false; return; }
      cargarPagos();
    } catch (e) {
      alert('No se pudo conectar. Intenta de nuevo.');
      b.disabled = false;
    }
  }

  $('periodoPagos').addEventListener('change', cargarPagos);
  // Con la pestaña Pagos abierta (y la página visible) la lista se renueva sola cada 15 s; si hay una
  // búsqueda escrita, se repite para no perder los resultados del servidor (p. ej. los usados ya borrados)
  setInterval(async () => {
    if (!cliente || document.visibilityState !== 'visible' || $('seccion-pagos').hidden) return;
    try {
      await cargarPagos();
      const texto = $('buscarPago').value;
      if (texto.replace(/\D/g, '').length >= 4) await buscarPagosServidor(texto);
    } catch (e) { /* el próximo intento */ }
  }, 15000);
  let esperaBusqueda = 0;
  $('buscarPago').addEventListener('input', () => {
    pintarPagos();
    clearTimeout(esperaBusqueda);
    esperaBusqueda = setTimeout(() => buscarPagosServidor($('buscarPago').value), 400);
  });

  async function llamarAdmin(accion, cuerpo, ruta = '/api/juego') {
    const { data: s } = await cliente.auth.getSession();
    const res = await fetch(`${ruta}?accion=${accion}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ((s && s.session && s.session.access_token) || '') },
      body: JSON.stringify(cuerpo || {}),
    });
    return res.json();
  }

  $('formPagoManual').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const msg = $('mensajePagoManual');
    const referencia = $('manualReferencia').value.replace(/\D/g, '');
    const monto = $('manualMonto').value.trim();
    if (referencia.length < 6) { msg.textContent = 'Escribe la referencia completa (solo números).'; return; }
    if (!monto) { msg.textContent = 'Escribe el monto en Bs.'; return; }
    const ultimos5 = referencia.slice(-6);
    $('btnPagoManual').disabled = true;
    let iguales = [];
    try {
      const [{ data }, borrados] = await Promise.all([
        cliente.from('pagos').select('referencia,monto,estado,recibido').like('referencia', `%${ultimos5}`).limit(20),
        usadosBorrados(ultimos5),
      ]);
      iguales = [...(data || []), ...borrados].filter((p) => p.referencia.endsWith(ultimos5));
    } catch (e) { /* sin la comprobación se pregunta igual */ }
    $('btnPagoManual').disabled = false;
    const mismo = iguales.find((p) => p.referencia === referencia);
    if (mismo) {
      msg.textContent = mismo.borrado
        ? `❌ Ese pago ya se usó el ${fecha(mismo.usado)}: no se puede agregar otra vez.`
        : `❌ Ese pago ya está en la lista (${(ESTADO_PAGO[mismo.estado] || [mismo.estado])[0]}): no hace falta agregarlo.`;
      return;
    }
    const aviso = iguales.length
      ? `\n\n⚠️ OJO: ya hay ${iguales.length === 1 ? 'otro pago que termina' : `${iguales.length} pagos que terminan`} en ${ultimos5}:\n`
        + iguales.map((p) => p.borrado
          ? `• ${p.referencia} · usado el ${fecha(p.usado)} (ya borrado)`
          : `• ${p.referencia} · ${bs(p.monto)} Bs · ${(ESTADO_PAGO[p.estado] || [p.estado])[0]} · llegó ${fecha(p.recibido)}`).join('\n')
        + `\n\nRevisa que no sea el mismo pago con otra referencia. Si los dos quedan libres, el cliente que escriba ${ultimos5} se lleva el más reciente.`
      : '';
    if (!confirm(`¿Agregar el pago ${referencia} por ${monto} Bs?\n\nQuedará libre para que el cliente lo use con sus últimos 6 dígitos (${ultimos5}).${aviso}`)) return;
    $('btnPagoManual').disabled = true;
    try {
      const r = await llamarAdmin('pago_manual', { referencia, monto, remitente: $('manualRemitente').value, nota: $('manualNota').value });
      msg.textContent = r.status === 'success'
        ? `✅ Pago agregado. El cliente ya puede usar …${referencia.slice(-6)}.`
        : (r.message || 'No se pudo agregar.');
      if (r.status === 'success') { $('formPagoManual').reset(); cargarPagos(); }
    } catch (e) {
      msg.textContent = 'No se pudo conectar. Intenta de nuevo.';
    } finally {
      $('btnPagoManual').disabled = false;
    }
  });

  $('btnLimpiarPagos').addEventListener('click', async () => {
    if (!confirm('¿Actualizar vencimientos?\n\nNo se borra ningún pago. Los pagos libres con más de 3 días pasan a "Vencido"; las referencias usadas se conservan y no se pueden reutilizar.')) return;
    const r = await llamarAdmin('pagos_limpiar');
    alert(r.status === 'success' ? `Listo: ${r.vencidos} pagos libres pasaron a vencido; ${r.parciales_vencidos || 0} pagos incompletos vencieron. No se borraron pagos.` : (r.message || 'No se pudo actualizar.'));
    cargarPagos();
  });

  // ---------------------------------------------------------------- recarga rápida (ventas por WhatsApp)
  // 1) Buscar el pago por su referencia (el servidor mira pagos + pagos_usados + "Revisar pagos" + recargas:
  //    las 4 revisiones de COMMON_MISTAKES #20). Si hay VARIOS pagos libres con esos dígitos, se elige cuál.
  // 2) Juego e ID: el ID se VERIFICA con la acción de la tienda y no se puede recargar sin verificarlo.
  // 3) Opciones de paquete con el monto del pago (±1 Bs). La recarga la hace el SERVIDOR por el camino
  //    normal (paso "recargar"): aparta el pago ELEGIDO, así el mismo pago solo puede gastarse una vez.
  let rapidaPago = null;        // el pago libre elegido ({ referencia, monto, remitente, recibido }): si hay varios, se toca uno de la lista
  let rapidaCatalogo = [];      // el catálogo del juego elegido (el mismo que ve la tienda, con precios)
  let rapidaOpciones = [];      // los paquetes ELEGIDOS (varios valen: el total no puede pasarse del pago + 50)
  let rapidaVerificado = null;  // { nombre } del ID verificado con el botón: sin verificar no hay recarga
  const RAPIDA = {
    referencia: $('rapidaReferencia'), juego: $('rapidaJuego'), buscar: $('btnRapidaBuscar'), estado: $('rapidaEstado'),
    pago: $('rapidaPago'), cuenta: $('rapidaCuenta'), id: $('rapidaId'), zona: $('rapidaZona'), campoZona: $('campoRapidaZona'),
    verificar: $('btnRapidaVerificar'), jugador: $('rapidaJugador'), opciones: $('rapidaOpciones'),
    notaOpciones: $('rapidaNotaOpciones'), lista: $('listaRapidaOpciones'), recargar: $('btnRapidaRecargar'),
    telefono: $('rapidaTelefono'),
  };
  const NOMBRE_RAPIDA = {
    freefire: 'Free Fire', bloodstrike: 'Blood Strike', mobilelegends: 'Mobile Legends', roblox: 'Roblox', giftcards: 'Gift Cards',
    arenabreakout: 'Arena Breakout', arenabreakoutinfinite: 'Arena Breakout Infinite', pubgmobile: 'PUBG Mobile',
    honorofkings: 'Honor of Kings', monsterhunteroutlanders: 'Monster Hunter Outlanders', farlight: 'Farlight 84',
    marvelrivals: 'Marvel Rivals', lordsmobile: 'Lords Mobile',
  };
  // Hasta 50 Bs de MENOS se acepta en esta herramienta (el dueño asume la diferencia). La tienda de la página
  // sigue con su margen de ±1 Bs (el servidor lo decide; esto es solo para mostrarlo igual aquí).
  const RANGO_RAPIDA_BS = 50;
  // El catálogo manda los precios como TEXTO formateado ("1.144,40", como los ve el cliente): se leen igual
  // que limpiarMontoVES del servidor (api/_lib/recarga-comun.js)
  const precioRapida = (valor) => {
    if (typeof valor === 'number') return Number.isFinite(valor) ? valor : 0;
    let m = String(valor ?? '').trim().replace(/[^0-9.,-]/g, '');
    if (!m) return 0;
    const coma = m.lastIndexOf(','), punto = m.lastIndexOf('.');
    if (coma > punto) m = m.replace(/\./g, '').replace(',', '.');
    else if (coma !== -1 && punto === -1) m = m.replace(',', '.');
    else if (punto !== -1 && coma === -1) {
      const partes = m.split('.');
      if (partes.length > 2 || (partes[1] || '').length === 3) m = m.replace(/\./g, '');
    }
    const n = parseFloat(m);
    return Number.isFinite(n) ? n : 0;
  };

  function reiniciarRapida(aviso = '') {
    rapidaPago = null; rapidaCatalogo = []; rapidaOpciones = []; rapidaVerificado = null;
    RAPIDA.referencia.value = ''; RAPIDA.id.value = ''; RAPIDA.zona.value = ''; RAPIDA.telefono.value = '';
    RAPIDA.pago.textContent = '';
    RAPIDA.cuenta.hidden = true; RAPIDA.opciones.hidden = true;
    RAPIDA.lista.textContent = ''; RAPIDA.notaOpciones.textContent = '';
    RAPIDA.recargar.hidden = true; RAPIDA.jugador.textContent = '';
    RAPIDA.estado.textContent = aviso;
    RAPIDA.buscar.disabled = false;
  }

  // Paso 1: buscar el pago
  RAPIDA.buscar.addEventListener('click', async () => {
    const referencia = RAPIDA.referencia.value.replace(/\D/g, '');
    if (referencia.length < 6) { RAPIDA.estado.textContent = 'Escribe los últimos 6 dígitos de la referencia (o la completa).'; return; }
    // Cada búsqueda empieza de cero: si esta falla, no queda nada del pago anterior por detrás
    rapidaPago = null; rapidaVerificado = null; rapidaOpcion = null;
    RAPIDA.cuenta.hidden = true; RAPIDA.opciones.hidden = true; RAPIDA.recargar.hidden = true;
    RAPIDA.lista.textContent = ''; RAPIDA.jugador.textContent = '';
    RAPIDA.buscar.disabled = true;
    RAPIDA.estado.textContent = 'Buscando el pago…';
    RAPIDA.pago.textContent = '';
    try {
      const r = await llamarAdmin('recarga_rapida', { paso: 'buscar', referencia }, '/api/recargar');
      if (r.status !== 'success') { RAPIDA.estado.textContent = r.message || 'No se pudo buscar. Intenta de nuevo.'; return; }
      // Lo primero: si el cliente ya tiene un pedido esperando en "Revisar pagos", ahí se resuelve (no aquí)
      if (r.pendiente) {
        RAPIDA.estado.textContent = `⏳ Esa referencia ya está esperando en "Revisar pagos" (paquete ${r.pendiente.paquete || '?'} · ${NOMBRE_RAPIDA[r.pendiente.juego] || r.pendiente.juego || '?'}). Apruébala ahí: el cliente ya tiene su pedido abierto.`;
        return;
      }
      if (!r.libre) {
        const usado = (r.pagos || []).find((p) => p.estado === 'usado') || (r.usados || [])[0];
        const hecha = (r.hechas || [])[0];
        RAPIDA.estado.textContent = usado
          ? `❌ Ese pago ya se usó el ${fecha(usado.usado)}${usado.referencia && usado.referencia !== referencia ? ` (pago ${usado.referencia})` : ''}: no se puede usar otra vez.${hecha ? ` Le diste: ${hecha.paquete} (${hecha.cuenta}).` : ''}`
          : hecha
            ? `❌ Ya hay una recarga con esa referencia (${hecha.paquete}, ${hecha.cuenta}, ${fecha(hecha.creado)}).`
            : r.fueraDeFecha
              ? '⏰ El pago superó el plazo de 3 días y ya no se puede usar.'
            : '🔍 No hay ningún pago con esos dígitos. Si el banco no manda notificación, agrégalo a mano en "Pagos recibidos".';
        return;
      }
      // Hay pago(s) libre(s). Si hay varios con esos dígitos, el administrador elige cuál es el del cliente
      RAPIDA.estado.textContent = '';
      const libres = (r.pagos || []).filter((p) => p.estado === 'verificado' && pagoDentroDe3Dias(p.recibido));
      const distinta = referencia.length >= 6 && libres.length === 1 && libres[0].referencia !== referencia;
      if (libres.length > 1) {
        rapidaPago = null;
        RAPIDA.cuenta.hidden = true;                       // hasta elegir no se sigue
        RAPIDA.pago.append(`⚠️ Hay ${libres.length} pagos libres que terminan en esos dígitos: toca el del cliente (se usará ESE, no el más reciente).`);
        const caja = el('div', 'lista-opciones');
        for (const p of libres) {
          const b = el('button', 'opcion-recarga');
          b.type = 'button';
          b.setAttribute('aria-pressed', 'false');
          b.append(el('strong', '', p.referencia), el('small', '', `${bs(p.monto)} Bs${p.remitente ? ' · ' + p.remitente : ''} · llegó ${fecha(p.recibido)}`));
          b.addEventListener('click', () => {
            rapidaPago = p;
            [...caja.children].forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
            RAPIDA.cuenta.hidden = false;
            rapidaCargarCatalogo();
          });
          caja.append(b);
        }
        RAPIDA.pago.append(caja);
        return;
      }
      rapidaPago = libres[0] || r.libre;
      RAPIDA.pago.textContent = `💚 Pago libre: ${rapidaPago.referencia} · ${bs(rapidaPago.monto)} Bs${rapidaPago.remitente ? ` · ${rapidaPago.remitente}` : ''} · llegó ${fecha(rapidaPago.recibido)}${distinta ? ' — ⚠️ es distinta de la que escribiste (otro formato del banco): se usará esta, que es la que tiene el sistema' : ''}`;
      RAPIDA.cuenta.hidden = false;
      rapidaCargarCatalogo();
    } catch (e) {
      RAPIDA.estado.textContent = 'No se pudo conectar. Intenta de nuevo.';
    } finally {
      RAPIDA.buscar.disabled = false;
    }
  });

  // Paso 2: el catálogo del juego elegido (público, el mismo que ve la tienda). Roblox responde en otro
  // formato ({ precios, stock }) y su "ID" es el usuario de Roblox (texto, no números). Gift Cards no pide
  // NINGÚN dato del cliente (el código no va a una cuenta): se salta la verificación y solo queda el WhatsApp.
  async function rapidaCargarCatalogo() {
    const juego = RAPIDA.juego.value;
    const esGift = juego === 'giftcards';
    RAPIDA.campoZona.hidden = juego !== 'mobilelegends';
    RAPIDA.id.closest('label').hidden = esGift;
    RAPIDA.verificar.hidden = esGift;
    RAPIDA.id.inputMode = juego === 'roblox' ? 'text' : 'numeric';
    RAPIDA.id.placeholder = juego === 'roblox' ? 'Ej. dude_perfect' : 'Ej. 8081285854';
    if (esGift) {
      rapidaVerificado = { nombre: '' };
      RAPIDA.jugador.textContent = 'Gift card: el código no va a ninguna cuenta — elige la tarjeta y envía.';
    } else {
      RAPIDA.jugador.textContent = '';
    }
    RAPIDA.opciones.hidden = true;
    RAPIDA.recargar.hidden = true;
    rapidaOpcion = null; rapidaCatalogo = [];
    try {
      const r = await (await fetch(`/api/juego?juego=${juego}&accion=precios`, { cache: 'no-store' })).json();
      rapidaCatalogo = juego === 'roblox'
        ? Object.entries(r.precios || {}).map(([nombre, precio]) => ({ paquete: nombre, precio, stock: (r.stock || {})[nombre] }))
        : Array.isArray(r.catalogo) ? r.catalogo : [];
    } catch (e) { /* al pintar avisa si está vacío */ }
    pintarRapidaOpciones();
  }
  // Cambiar el juego o el ID invalida la verificación: hay que verificar otra vez
  RAPIDA.juego.addEventListener('change', () => { rapidaVerificado = null; RAPIDA.jugador.textContent = ''; rapidaCargarCatalogo(); });
  [RAPIDA.id, RAPIDA.zona].forEach((c) => c.addEventListener('input', () => {
    if (rapidaVerificado) { rapidaVerificado = null; RAPIDA.jugador.textContent = 'Cambiaste el ID: verifícalo otra vez.'; }
    pintarRapidaOpciones();
  }));

  // Verificar el ID con la misma acción que usan las tiendas: OBLIGATORIO (sin verificar no hay recarga).
  // Formatos de respuesta: FF = { valid, player_name } (valid: false sin mensaje = no existe); BS/ML =
  // { valid, verificado, player_name } (verificado: false = no se pudo comprobar, hay que reintentar).
  // Roblox no tiene verificador (el código se canjea el cliente): se valida el FORMATO del usuario y listo.
  RAPIDA.verificar.addEventListener('click', async () => {
    const juego = RAPIDA.juego.value;
    const id = juego === 'roblox' ? RAPIDA.id.value.trim() : RAPIDA.id.value.replace(/\D/g, '');
    const zona = RAPIDA.zona.value.replace(/\D/g, '');
    if (juego === 'roblox') {
      if (!/^[A-Za-z0-9_]{2,30}$/.test(id)) {
        rapidaVerificado = null;
        RAPIDA.jugador.textContent = 'Escribe el usuario de Roblox del cliente (letras, números y _).';
        pintarRapidaOpciones();
        return;
      }
      rapidaVerificado = { nombre: '' };
      RAPIDA.jugador.textContent = `✓ Usuario "${id}" válido. Revísalo bien: con ese nombre queda registrado el código.`;
      pintarRapidaOpciones();
      return;
    }
    if (id.length < 5 || (juego === 'mobilelegends' && !zona)) {
      RAPIDA.jugador.textContent = `Escribe el ID del jugador${juego === 'mobilelegends' ? ' y su Zona ID' : ''}.`;
      return;
    }
    RAPIDA.jugador.textContent = 'Verificando…';
    RAPIDA.verificar.disabled = true;
    try {
      const r = await (await fetch(`/api/juego?juego=${juego}&accion=verificar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(juego === 'mobilelegends' ? { id, zona } : { id }),
      })).json();
      // Cada juego responde distinto: FF manda { valid, player_name } (sin "verificado"; valid: false sin
      // mensaje = el ID no existe), BS y ML mandan "verificado" (false = no se pudo comprobar, reintenta)
      if (r.valid === true && r.verificado !== false) {
        rapidaVerificado = { nombre: String(r.player_name || '').slice(0, 60) };
        RAPIDA.jugador.textContent = rapidaVerificado.nombre
          ? `✅ ${rapidaVerificado.nombre} (ID ${id}${zona ? ` · Zona ${zona}` : ''})`
          : `✅ ID ${id} verificado.`;
      } else if (r.valid === false && r.verificado !== false && !r.message) {
        // FF: valid: false sin "verificado" y sin mensaje = lo comprobó y NO existe
        rapidaVerificado = null;
        RAPIDA.jugador.textContent = `❌ Ese ID no existe en ${NOMBRE_RAPIDA[juego]}. Revísalo con el cliente: sin verificar no se hace la recarga.`;
      } else if (r.message) {
        // El mensaje del servidor (BS/ML "no existe", "demasiadas verificaciones", "verificador lento"…)
        rapidaVerificado = null;
        RAPIDA.jugador.textContent = `⚠️ ${r.message} Corrígelo o toca "Verificar ID" otra vez: sin verificar no se hace la recarga.`;
      } else {
        rapidaVerificado = null;
        RAPIDA.jugador.textContent = '⚠️ El verificador no respondió. Espera un momento y toca "Verificar ID" otra vez: sin verificar no se hace la recarga.';
      }
    } catch (e) {
      rapidaVerificado = null;
      RAPIDA.jugador.textContent = '⚠️ No se pudo comprobar el ID. Toca "Verificar ID" otra vez: sin verificar no se hace la recarga.';
    } finally {
      RAPIDA.verificar.disabled = false;
      pintarRapidaOpciones();
    }
  });

  // Paso 3: TODOS los paquetes de la página (los mismos que ve la tienda), del más barato al más caro.
  // Solo con el ID VERIFICADO. Se pueden elegir VARIOS (combo): al elegir, los que YA NO CABEN en lo que
  // queda del pago (máximo 50 Bs de menos) se bloquean AL INSTANTE y solo quedan tocables los que sí suman.
  // En Roblox va uno por pago (los códigos van separados).
  function pintarRapidaOpciones() {
    if (!rapidaPago) return;
    const listo = !!rapidaVerificado;                 // la puerta: sin verificar no hay opciones ni recarga
    RAPIDA.opciones.hidden = !listo;
    RAPIDA.recargar.hidden = true;
    rapidaOpciones = [];
    RAPIDA.lista.textContent = '';
    if (!listo) return;
    const monto = Number(rapidaPago.monto) || 0;
    // Los precios llegan como texto ("1.144,40"): se normalizan UNA vez y de ahí en adelante son números
    const conPrecio = rapidaCatalogo.map((p) => ({ ...p, precio: precioRapida(p.precio) }))
      .filter((p) => p.precio > 0).sort((a, z) => a.precio - z.precio);
    RAPIDA.notaOpciones.textContent = conPrecio.length
      ? `El pago es de ${bs(monto)} Bs. Toca los paquetes que pidió el cliente (pueden ser varios; el total no puede pasarse de ${bs(monto + RANGO_RAPIDA_BS)} Bs):`
      : 'No se pudo leer el catálogo de precios. Toca "Buscar pago" otra vez o revisa Precios en el panel.';
    for (const p of conPrecio) {
      const nombre = String(p.diamantes || p.paquete || '').trim();
      if (!nombre) continue;
      const precio = p.precio;                          // ya viene normalizado arriba
      const agotado = RAPIDA.juego.value === 'roblox' && p.stock === 'agotado';
      const b = el('button', 'opcion-recarga');
      b.type = 'button';
      b.dataset.nombre = nombre;
      b.dataset.precio = String(precio);
      if (agotado) b.dataset.agotado = '1';
      b.dataset.base = agotado
        ? `${bs(precio)} Bs · agotado (sin códigos)`
        : precio > monto
          ? `${bs(precio)} Bs · faltan ${bs(precio - monto)} Bs (tú pones la diferencia)`
          : `${bs(precio)} Bs${monto - precio > 0 ? ` · sobra ${bs(monto - precio)} Bs` : ''}`;
      b.setAttribute('aria-pressed', 'false');
      b.append(el('strong', '', nombre), el('small', '', b.dataset.base));
      b.addEventListener('click', () => {
        if (agotado) {
          RAPIDA.notaOpciones.textContent = `⚠️ ${nombre} está agotado (sin códigos): carga códigos en Panel → Roblox o elige otro.`;
          return;
        }
        // ¿Ya está elegido? Un toque lo quita (y libera presupuesto para los demás)
        const i = rapidaOpciones.findIndex((o) => o.nombre === nombre && o.precio === precio);
        if (i >= 0) {
          rapidaOpciones.splice(i, 1);
          pintarRapidaSeleccion(monto);
          return;
        }
        const total = Math.round(rapidaOpciones.reduce((s, o) => s + o.precio, 0) * 100) / 100;
        // No cabe ni solo (más de 50 Bs de menos)
        if (precio > monto + RANGO_RAPIDA_BS) {
          RAPIDA.notaOpciones.textContent = `⚠️ ${nombre} cuesta ${bs(precio)} Bs y el pago es de ${bs(monto)}: FALTAN ${bs(precio - monto)} Bs (más de ${RANGO_RAPIDA_BS}). No entra ni en el combo — cobra la diferencia o elige otros.`;
          return;
        }
        // No cabe CON LO QUE YA LLEVAS: aquí es donde se frena el exceso
        if (total + precio > monto + RANGO_RAPIDA_BS) {
          RAPIDA.notaOpciones.textContent = `⚠️ ${nombre} (${bs(precio)} Bs) no cabe con lo que llevas (${bs(total)} Bs): te pasarías por ${bs(total + precio - monto)} Bs. Quita un paquete o elige uno más chico.`;
          return;
        }
        if (RAPIDA.juego.value === 'roblox' || RAPIDA.juego.value === 'giftcards') rapidaOpciones = [{ nombre, precio }];
        else rapidaOpciones.push({ nombre, precio });
        if (rapidaOpciones.length > 5) {
          rapidaOpciones.pop();
          RAPIDA.notaOpciones.textContent = 'Máximo 5 paquetes por venta.';
        }
        pintarRapidaSeleccion(monto);
      });
      RAPIDA.lista.append(b);
    }
    pintarRapidaSeleccion(monto);                       // estado inicial (nada elegido)
  }

  // Estado de la selección: marca los elegidos y BLOQUEA AL INSTANTE los que ya no caben en lo que queda
  // del presupuesto (pago + 50). El servidor lo revisa otra vez al enviar: esto es solo para que no te pases.
  function pintarRapidaSeleccion(monto) {
    const presupuesto = monto + RANGO_RAPIDA_BS;
    const total = Math.round(rapidaOpciones.reduce((s, o) => s + o.precio, 0) * 100) / 100;
    [...RAPIDA.lista.children].forEach((b) => {
      const precio = Number(b.dataset.precio) || 0;
      const marcado = rapidaOpciones.some((o) => o.nombre === b.dataset.nombre && String(o.precio) === b.dataset.precio);
      b.setAttribute('aria-pressed', String(marcado));
      // El elegido queda tocable (para quitarlo); los demás solo si caben en lo que queda
      const cabe = marcado || (b.dataset.agotado !== '1' && total + precio <= presupuesto);
      b.setAttribute('aria-disabled', String(!cabe));
      const small = b.querySelector('small');
      if (small) small.textContent = !cabe && b.dataset.agotado !== '1'
        ? `${bs(precio)} Bs · no cabe con lo que llevas`
        : b.dataset.base;
    });
    if (!rapidaOpciones.length) { RAPIDA.recargar.hidden = true; return; }
    const falta = Math.max(0, total - monto);
    RAPIDA.notaOpciones.textContent = falta > 0
      ? `Llevas ${rapidaOpciones.length} ${rapidaOpciones.length === 1 ? 'paquete' : 'paquetes'}: ${bs(total)} Bs de un pago de ${bs(monto)} · TÚ pones la diferencia de ${bs(falta)} Bs.`
      : `Llevas ${rapidaOpciones.length} ${rapidaOpciones.length === 1 ? 'paquete' : 'paquetes'}: ${bs(total)} Bs de un pago de ${bs(monto)} · sobra ${bs(monto - total)} Bs. Los que no caben quedaron apagados.`;
    RAPIDA.recargar.hidden = false;
  }

  // Hacer la recarga (el servidor repite todo el flujo de la tienda). Varios paquetes valen: el servidor
  // revisa que la SUMA no se pase del pago. En Roblox el "ID" es el usuario (texto) y la entrega es un
  // CÓDIGO que el servidor le devuelve aquí para que lo mande por WhatsApp.
  RAPIDA.recargar.addEventListener('click', async () => {
    if (!rapidaPago || !rapidaOpciones.length) return;
    const juego = RAPIDA.juego.value;
    const id = juego === 'roblox' ? RAPIDA.id.value.trim() : RAPIDA.id.value.replace(/\D/g, '');
    const zona = RAPIDA.zona.value.replace(/\D/g, '');
    if (!rapidaVerificado) { RAPIDA.estado.textContent = 'Verifica el ID del jugador antes: sin verificar no se hace la recarga.'; return; }
    if (juego === 'roblox') {
      if (!/^[A-Za-z0-9_]{2,30}$/.test(id)) { RAPIDA.estado.textContent = 'Escribe el usuario de Roblox del cliente (letras, números y _).'; return; }
    } else if (juego === 'giftcards') {
      // Gift card: no va a ninguna cuenta (nada que comprobar)
    } else if (id.length < 5 || (juego === 'mobilelegends' && !zona)) {
      RAPIDA.estado.textContent = 'Escribe el ID del jugador' + (juego === 'mobilelegends' ? ' y su Zona ID' : '') + '.';
      return;
    }
    // WhatsApp del cliente (opcional): se valida aquí y otra vez en el servidor
    const telCrudo = RAPIDA.telefono.value.replace(/\D/g, '');
    let telefonoOk = '';
    if (telCrudo) {
      let t = telCrudo.startsWith('58') ? telCrudo.slice(2) : telCrudo;
      if (t.startsWith('0')) t = t.slice(1);
      if (/^4(12|14|16|22|24|26)\d{7}$/.test(t)) telefonoOk = `+58${t}`;
      else { RAPIDA.estado.textContent = 'El WhatsApp no parece un celular venezolano (ej. 0414-1234567). Corrígelo o déjalo vacío.'; return; }
    }
    const monto = Number(rapidaPago.monto) || 0;
    const total = Math.round(rapidaOpciones.reduce((s, o) => s + o.precio, 0) * 100) / 100;
    const sobra = monto - total;
    const falta = Math.max(0, total - monto);
    const porCiento = monto > 0 ? Math.round((sobra / monto) * 100) : 0;
    const paquetesTexto = rapidaOpciones.map((o) => `• ${o.nombre} — ${bs(o.precio)} Bs`).join('\n');
    const resumen = `¿Hacer ${rapidaOpciones.length > 1 ? `la venta de ${rapidaOpciones.length} paquetes` : 'la recarga'}?\n\nPago: ${rapidaPago.referencia} · ${bs(monto)} Bs\n${NOMBRE_RAPIDA[juego]}:\n${paquetesTexto}\nTotal: ${bs(total)} Bs\n${juego === 'roblox' ? `Usuario: ${id}\n(El código te llega a ti para que se lo mandes)` : juego === 'giftcards' ? 'Gift card: el código no va a ninguna cuenta (te llega a ti para que lo mandes)' : `Jugador: ID ${id}${zona ? ` (${zona})` : ''}`}${rapidaVerificado.nombre ? `\nNombre: ${rapidaVerificado.nombre}` : ''}${telefonoOk ? `\nWhatsApp: ${telefonoOk}` : ''}`
      + (falta > 0 && falta <= RANGO_RAPIDA_BS
        ? `\n\n⚠️ El pago no alcanza por ${bs(falta)} Bs: TÚ asumes la diferencia. ¿Seguro?`
        : '')
      + (sobra > 0 && sobra > monto * 0.10
        ? `\n\n⚠️ OJO: el pago fue ${bs(monto)} Bs y queda SOBRANDO ${bs(sobra)} Bs (${porCiento} % del pago). ¿Seguro que no le das otro paquete?`
        : '');
    if (!confirm(resumen)) return;
    RAPIDA.recargar.disabled = true;
    RAPIDA.estado.textContent = (juego === 'roblox' || juego === 'giftcards') ? 'Comprando el código… (si se compra en Central One puede tardar hasta 2 minutos)' : `Haciendo la venta${rapidaOpciones.length > 1 ? ` de ${rapidaOpciones.length} paquetes` : ''}… (puede tardar hasta un minuto por paquete)`;
    try {
      const r = await llamarAdmin('recarga_rapida', { paso: 'recargar', referencia: rapidaPago.referencia, juego, id, zona, paquetes: rapidaOpciones.map((o) => o.nombre), ...(telefonoOk && { telefono: telefonoOk }) }, '/api/recargar');
      const aviso = r.recarga || r.message || 'No se pudo. Intenta de nuevo.';
      if (r.status === 'success' && r.ok === true) {
        const paqueteOk = rapidaOpciones.map((o) => o.nombre).join(' + ');
        reiniciarRapida(aviso);
        // Roblox: el código ES la recarga — se muestra aquí, se copia al tocarlo
        if (r.codigo) {
          const codigo = String(r.codigo);
          const caja = el('div', 'lista-opciones');
          const cuadro = el('button', 'opcion-recarga');
          cuadro.type = 'button';
          cuadro.setAttribute('aria-pressed', 'false');
          const mini = el('small', '', 'toca para copiar');
          cuadro.append(el('strong', '', codigo), mini);
          cuadro.addEventListener('click', () => {
            if (navigator.clipboard) navigator.clipboard.writeText(codigo).catch(() => {});
            mini.textContent = '¡copiado!';
          });
          caja.append(cuadro);
          RAPIDA.estado.append(caja);
        }
        // Botón directo para avisarle al cliente (con el código incluido si es de Roblox)
        if (telefonoOk) RAPIDA.estado.append(' ', enlaceWhatsapp(telefonoOk, r.codigo
          ? `¡Listo! Tu código de ${NOMBRE_RAPIDA[juego]} (${paqueteOk}) es: ${r.codigo} 🎮 Canjéalo cuando quieras. Gracias por comprar en Level Up`
          : `¡Listo! Tu recarga de ${NOMBRE_RAPIDA[juego]} (${paqueteOk}) ya está en camino 🎮 Gracias por comprar en Level Up`));
      } else {
        RAPIDA.estado.textContent = aviso;
      }
    } catch (e) {
      RAPIDA.estado.textContent = 'No se pudo conectar. Revisa si la recarga salió (Pedidos) antes de repetirla.';
    } finally {
      RAPIDA.recargar.disabled = false;
    }
  });

  // "Entrar con Google": si había otra cuenta (no administradora), primero se cierra
  $('btnEntrarAdmin').addEventListener('click', async (ev) => {
    ev.preventDefault();
    try { if (window.Sesion && Sesion.hay()) await Sesion.salir(); } catch (e) { /* igual se va a entrar */ }
    location.href = $('btnEntrarAdmin').href;
  });

  // ---------------------------------------------------------------- arranque
  (async function iniciar() {
    if (!window.Sesion) return estado('No se pudo cargar el inicio de sesión. Recarga la página.', false);
    cliente = await Sesion.cliente();
    if (!cliente) return estado('El inicio de sesión no está disponible.', false);
    const { data } = await cliente.auth.getSession();
    if (!data || !data.session) return estado('Entra con tu cuenta de Google de administrador.', true);
    const { data: esAdmin, error } = await cliente.rpc('es_admin');
    if (error || esAdmin !== true) return estado('Esta cuenta no es administradora. Entra con la cuenta correcta.', true);
    $('panelEstado').hidden = true;
    $('panel').hidden = false;
    await Promise.all([cargarResumen(), cargarPedidos(), cargarSaldo(), cargarRevision(), cargarManuales().catch(() => {}), cargarAlarma().catch(() => {}), cargarVigilante().catch(() => {}), estadoAvisosAdmin().catch(() => {}), cargarModoFF().catch(() => {}), cargarHojas().catch(() => {}), cargarMantenimiento().catch(() => {}), cargarPorAprobar().catch(() => {})]);
    escuchar();
  })();
})();
