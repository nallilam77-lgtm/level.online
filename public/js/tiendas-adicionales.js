// Lógica compartida de las tiendas adicionales. El navegador recibe nombres, precios e imágenes;
// nunca recibe los identificadores internos de producto ni llaves privadas.
(function () {
  const CONFIG = {
    arenabreakout: { nombre: 'Arena Breakout', zona: 'ARENA BREAKOUT', logo: '/img/juegos/arenabreakout.png', validaId: false },
    arenabreakoutinfinite: { nombre: 'Arena Breakout Infinite', zona: 'ARENA BREAKOUT INFINITE', logo: '/img/juegos/arenabreakoutinfinite.png', validaId: false },
    pubgmobile: { nombre: 'PUBG Mobile', zona: 'BATTLEGROUNDS MOBILE', logo: '/img/juegos/pubgmovile.png', validaId: true },
    honorofkings: { nombre: 'Honor of Kings', zona: 'HONOR OF KINGS', logo: '/img/juegos/honorofking.png', validaId: false },
    monsterhunteroutlanders: { nombre: 'Monster Hunter Outlanders', zona: 'MONSTER HUNTER OUTLANDERS', logo: '/img/juegos/monsterhunteroutlanders.png', validaId: false },
    farlight: { nombre: 'Farlight 84', zona: 'FARLIGHT 84', logo: '/img/juegos/farlight.png', validaId: false },
    marvelrivals: { nombre: 'Marvel Rivals', zona: 'MARVEL RIVALS', logo: '/img/juegos/marvelrivals.png', validaId: false },
    lordsmobile: { nombre: 'Lords Mobile', zona: 'LORDS MOBILE', logo: '/img/juegos/lordsmobile.png', validaId: false },
    robloxid: { nombre: 'Roblox por ID', zona: 'ROBLOX POR ID', logo: '/img/juegos/emblema-roblox.webp?v=1', validaId: false, usaUsuario: true },
    tiktok: { nombre: 'TikTok', zona: 'TIKTOK MONEDAS', logo: '/tik_tok.png?v=1', validaId: false, advertencia: true },
  };
  const juego = document.body.dataset.juego;
  const config = CONFIG[juego];
  if (!config) return;
  const panel = document.querySelector('.panel');
  const topbar = document.querySelector('.topbar');
  if (panel && topbar) panel.prepend(topbar);

  const $ = (id) => document.getElementById(id);
  const moneda = (n) => `${Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs`;
  const CORREO = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
  const nombreVisible = (valor) => String(valor || '')
    .replace(/^(?:C\?digo|Código)\s+(?:\?|·|[-–])\s*(\d+)\s+TOKENS$/i, 'Código · $1 Tokens');
  const tarjeta = $('productos');
  const estado = $('estado');
  const botonComprar = $('comprar');
  const textoBotonComprar = botonComprar.textContent;
  const idInput = $('idJugador');
  const idWrap = $('grupoId');
  const idSection = $('accountSection');
  const idStatus = $('idStatus');
  const avisoId = $('avisoId');
  const aceptoId = $('confirmoIdCheck');
  const aceptoIdWrap = $('confirmoId');
  const file = $('comprobante');
  let catalogoBase = [];
  let seleccionado = null;
  let pagoBanco = null;
  let descuento = null;
  let cargando = false;
  let iniciando = false;
  let compraTerminada = false;
  let pedidoConfirmado = null;
  const complementosPendientes = new Map();
  let validacion = null;
  let idConfirmado = false;
  let termsAceptado = false;

  const nombre = $('nombreJuego');
  const titulo = $('tituloJuego');
  const subtitulo = $('subtituloJuego');
  const arte = $('arteJuego');
  const logo = $('logoJuego');
  document.title = `Recargas ${config.nombre} · Level Up`;
  nombre.textContent = config.zona;
  titulo.textContent = config.nombre;
  subtitulo.textContent = juego === 'honorofkings'
    ? 'Recargas directas a tu cuenta y códigos de canje disponibles.'
    : juego === 'pubgmobile'
      ? 'UC, WOW Coins y pases para tu cuenta.'
      : juego === 'robloxid'
        ? 'Robux directos a tu cuenta por usuario: no es un código de canje.'
        : 'Elige tu paquete y recibe la recarga en tu cuenta.';
  arte.style.backgroundImage = 'radial-gradient(ellipse at center, rgba(var(--game-rgb), 0.1), transparent 75%)';
  logo.src = config.logo;
  logo.alt = `${config.nombre} — Level Up`;

  // Todo el ciclo de las páginas base, compartido por las diez tiendas adicionales:
  // confirmación → procesamiento → insuficiente / error / código / pedido en proceso.
  document.body.insertAdjacentHTML('beforeend', `
    <div id="modalConfirmacion" class="overlay-pantalla" hidden role="dialog" aria-modal="true" aria-labelledby="tituloConfirmacion">
      <div class="modal-content">
        <h2 class="modal-titulo" id="tituloConfirmacion">⚠️ CONFIRMA TU PEDIDO</h2>
        <dl class="confirmacion-resumen">
          <div id="filaConfirmacionCuenta"><dt id="confirmacionEtiquetaCuenta">ID de Jugador:</dt><dd id="confirmacionCuenta"></dd></div>
          <div id="filaConfirmacionJugador"><dt>Jugador:</dt><dd id="confirmacionJugador"></dd></div>
          <div><dt>Recibirás:</dt><dd id="confirmacionPaquete"></dd></div>
          <div><dt>Entrega:</dt><dd id="confirmacionEntrega"></dd></div>
          <div><dt>Tu Pago:</dt><dd id="confirmacionMonto"></dd></div>
          <div><dt>WhatsApp:</dt><dd id="confirmacionWhatsapp"></dd></div>
          <div><dt>Referencia:</dt><dd id="confirmacionReferencia"></dd></div>
        </dl>
        <p class="confirmacion-aviso" id="confirmacionAviso"></p>
        <div class="modal-botones">
          <button class="btn-secondary" id="btnCancelarConfirmacion" type="button">REVISAR</button>
          <button class="btn-primary" id="btnConfirmarPedido" type="button">¡SÍ, ENVIAR!</button>
        </div>
      </div>
    </div>
    <div id="pantallaProcesando" class="overlay-pantalla" hidden role="alertdialog" aria-modal="true" aria-labelledby="textoContadorAnimado" aria-busy="true">
      <div class="modal-anime-card" id="cajaContenedorAnime">
        <div class="anime-avatar-box"><picture><source srcset="/jugando.webp" type="image/webp"><img src="/jugando.gif" alt="Procesando compra" width="120" height="120" loading="lazy"></picture></div>
        <div class="anime-status-text" id="textoContadorAnimado" aria-live="polite">🔍 Iniciando sistema...</div>
        <div class="progress-bar-container" role="progressbar" aria-label="Progreso de la compra" aria-valuemin="0" aria-valuemax="100" aria-valuenow="5"><div class="progress-bar-fill" id="barraProgresoFill" style="width: 5%;"></div></div>
        <p class="procesando-nota">No cierres esta página ni vuelvas a pagar mientras verificamos tu pedido.</p>
      </div>
    </div>
    <div id="modalInsuficiente" class="overlay-pantalla" hidden role="dialog" aria-modal="true" aria-labelledby="tituloInsuficiente">
      <div class="modal-content warning-theme">
        <h2 class="modal-titulo" id="tituloInsuficiente">⚠️ PAGO INSUFICIENTE</h2>
        <p class="modal-texto">Tu pago quedó guardado. Para completar este mismo pedido, paga la diferencia y escribe los últimos 6 dígitos del nuevo pago.</p>
        <div class="monto-detalle"><div class="monto-item red"><span>Falta por pagar:</span><strong id="completarFaltante"></strong></div></div>
        <label class="field" for="inputRefCompletar">Últimos 6 dígitos del nuevo pago
          <input class="input" id="inputRefCompletar" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="Ej. 123456">
        </label>
        <p class="modal-nota" id="completarNota" role="status"></p>
        <button class="btn-primary" id="btnCompletarPago" type="button">COMPLETAR PAGO</button>
        <a class="btn-whatsapp" id="insuficienteSoporte" href="#" target="_blank" rel="noopener noreferrer">💬 ESCRIBIR A SOPORTE</a>
        <button class="btn-cerrar-dark" id="btnCerrarInsuficiente" type="button">ENTENDIDO</button>
      </div>
    </div>
    <div id="modalPagoNoEncontrado" class="overlay-pantalla" hidden role="alertdialog" aria-modal="true" aria-labelledby="tituloErrorGeneral">
      <div class="modal-content error-theme">
        <h2 class="modal-titulo" id="tituloErrorGeneral">❌ ATENCIÓN</h2>
        <p id="textoErrorPago" class="modal-texto">Tuvimos algunos inconvenientes procesando tu solicitud.</p>
        <div id="notaErrorExtra" class="modal-nota danger"></div>
        <a id="errorSoporte" class="btn-whatsapp" href="#" target="_blank" rel="noopener noreferrer">💬 ESCRIBIR A SOPORTE</a>
        <button class="btn-cerrar-dark" id="btnCerrarErrorGeneral" type="button">ENTENDIDO</button>
      </div>
    </div>
    <div id="modalEnProceso" class="overlay-pantalla" hidden role="dialog" aria-modal="true" aria-labelledby="tituloEnProceso">
      <div class="modal-content warning-theme">
        <div class="loader-spinner" aria-hidden="true"></div>
        <h2 class="modal-titulo" id="tituloEnProceso">¡RECARGA EN PROCESO!</h2>
        <p class="modal-texto" id="textoEnProceso">Tu pago fue verificado. La recarga puede tardar un poco más en reflejarse.</p>
        <div class="modal-nota warning" id="notaEnProceso">⏳ No vuelvas a pagar la misma referencia. Consulta el estado desde el inicio o tu perfil.</div>
        <a class="btn-whatsapp" id="procesoSoporte" href="#" target="_blank" rel="noopener noreferrer">💬 ESCRIBIR A SOPORTE</a>
        <button class="btn-cerrar-dark" id="btnCerrarEnProceso" type="button">ENTENDIDO</button>
      </div>
    </div>
    <div id="modalExitosa" class="overlay-pantalla" hidden role="dialog" aria-modal="true" aria-labelledby="tituloExito">
      <div class="modal-content success-theme">
        <div class="modal-icono" aria-hidden="true">✅</div>
        <h2 class="modal-titulo" id="tituloExito">¡CÓDIGO LISTO!</h2>
        <p class="modal-texto" id="textoExito">Guarda este código para canjearlo.</p>
        <div class="tx-caja success" id="codigoExito"></div>
        <button class="btn-primary" id="btnCopiarCodigoExito" type="button">📋 COPIAR CÓDIGO</button>
        <button class="btn-comprobante" data-comprobante-ultimo type="button">GUARDAR COMPROBANTE</button>
        <button class="btn-cerrar-dark" id="btnCerrarExito" type="button">ENTENDIDO</button>
      </div>
    </div>`);

  const modalConfirmacion = $('modalConfirmacion');
  const pantallaProcesando = $('pantallaProcesando');
  const modalInsuficiente = $('modalInsuficiente');
  const modalPagoNoEncontrado = $('modalPagoNoEncontrado');
  const modalEnProceso = $('modalEnProceso');
  const modalExitosa = $('modalExitosa');
  let tipoResultado = '';
  let complementoResolver = null;
  const enlaceSoporte = `https://wa.me/584228887089?text=${encodeURIComponent(`Hola Level Up, necesito ayuda con mi recarga de ${config.nombre}.`)}`;
  ['errorSoporte', 'procesoSoporte', 'insuficienteSoporte'].forEach((id) => { $(id).href = enlaceSoporte; });

  function sincronizarVentanas() {
    const abierta = [...document.querySelectorAll('.overlay-pantalla, .adv-overlay')].some((ventana) => !ventana.hidden);
    document.body.classList.toggle('modal-abierto', abierta);
    // El foco no puede escapar al checkout que queda detrás del diálogo.
    document.querySelector('.shell')?.toggleAttribute('inert', abierta);
    $('stickyCta')?.toggleAttribute('inert', abierta);
  }

  function abrirVentana(ventana) {
    ventana.hidden = false;
    sincronizarVentanas();
  }

  function cerrarVentana(ventana) {
    ventana.hidden = true;
    sincronizarVentanas();
  }

  function actualizarProceso(texto, progreso) {
    $('textoContadorAnimado').textContent = texto;
    $('barraProgresoFill').style.width = `${progreso}%`;
    document.querySelector('.progress-bar-container').setAttribute('aria-valuenow', String(progreso));
  }

  function abrirProceso(texto, progreso) {
    actualizarProceso(texto, progreso);
    $('seccionPago').setAttribute('aria-busy', 'true');
    abrirVentana(pantallaProcesando);
  }

  function cerrarProceso() {
    cerrarVentana(pantallaProcesando);
    $('seccionPago').removeAttribute('aria-busy');
  }

  const pausaVisual = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function mostrarErrorGeneral(titulo, mensaje, nota = '') {
    cerrarProceso();
    $('tituloErrorGeneral').textContent = titulo;
    $('textoErrorPago').textContent = mensaje;
    $('notaErrorExtra').textContent = nota;
    $('notaErrorExtra').hidden = !nota;
    abrirVentana(modalPagoNoEncontrado);
    $('btnCerrarErrorGeneral').focus({ preventScroll: true });
  }

  function mostrarErrorServidor(data) {
    const mensaje = String(data?.message || 'No pudimos procesar el pedido. Si pagaste, contacta soporte antes de intentarlo otra vez.');
    const texto = mensaje.toLowerCase();
    if (texto.includes('repetid')) {
      mostrarErrorGeneral('❌ REFERENCIA REPETIDA', mensaje, 'Si ese pedido es tuyo, espera su confirmación y no vuelvas a enviar la misma referencia.');
    } else if (texto.includes('usado') || texto.includes('usada') || texto.includes('gastado') || texto.includes('procesando esta referencia')) {
      mostrarErrorGeneral('❌ PAGO YA USADO', 'El sistema detectó que esta referencia ya fue utilizada en otro pedido.', `${mensaje}\n\nSi crees que esto es un error, escribe a soporte con la referencia completa.`);
    } else if (texto.includes('no encontr') || texto.includes('no existe') || texto.includes('no localiz')) {
      mostrarErrorGeneral('❌ PAGO NO ENCONTRADO', mensaje, 'Verifica los últimos 6 dígitos, que el monto sea exacto y que hayas pagado al banco correcto. Si acabas de pagar, espera un minuto antes de intentarlo de nuevo.');
    } else {
      mostrarErrorGeneral('❌ ERROR', mensaje, 'Si ya pagaste, no vuelvas a pagar la misma referencia. Escribe a soporte para revisar tu caso.');
    }
    mostrar(mensaje, 'error');
  }

  function pedirReferenciaComplemento(data) {
    return new Promise((resolve) => {
      complementoResolver = resolve;
      $('completarFaltante').textContent = moneda(data.faltante);
      $('inputRefCompletar').value = '';
      $('completarNota').textContent = '';
      abrirVentana(modalInsuficiente);
      $('inputRefCompletar').focus({ preventScroll: true });
    });
  }

  function resolverComplemento(referencia) {
    if (!complementoResolver) return;
    const resolver = complementoResolver;
    complementoResolver = null;
    cerrarVentana(modalInsuficiente);
    resolver(referencia);
  }

  function abrirResultado() {
    if (tipoResultado === 'codigo') {
      $('codigoExito').textContent = $('codigoDigital').textContent;
      abrirVentana(modalExitosa);
      $('btnCerrarExito').focus({ preventScroll: true });
      return;
    }
    if (tipoResultado === 'proceso') {
      abrirVentana(modalEnProceso);
      $('btnCerrarEnProceso').focus({ preventScroll: true });
      return;
    }
    $('resultado').scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'center' });
  }

  function cerrarResultado(ventana) {
    cerrarVentana(ventana);
    $('resultado').scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'center' });
  }

  function mostrar(texto, tipo = '') {
    estado.textContent = texto;
    estado.className = `message ${tipo}`.trim();
  }

  function actualizarPaso(paso) {
    const orden = ['id', 'paquete', 'pago', 'confirmar'];
    const necesitaId = seleccionado
      ? seleccionado.requiereId === true
      : catalogoBase.some((item) => item.requiereId === true);
    const actual = necesitaId && !idConfirmado
      ? 'id'
      : !seleccionado
        ? 'paquete'
        : paso === 'confirmar'
          ? 'confirmar'
          : 'pago';
    const indiceActual = orden.indexOf(actual);
    document.querySelectorAll('#stepper .stepper-item').forEach((item, index) => {
      const indice = orden.indexOf(item.dataset.step);
      item.classList.toggle('active', indice === indiceActual);
      item.classList.toggle('done', indice < indiceActual);
    });
    document.getElementById('stepTitleId')?.classList.toggle('done', !necesitaId || idConfirmado);
    document.getElementById('stepTitlePaquete')?.classList.toggle('done', Boolean(seleccionado));
    document.getElementById('stepTitlePago')?.classList.toggle('done', paso === 'confirmar');
  }

  function textoPaso(paso) {
    const items = [...document.querySelectorAll('#stepper .stepper-item')];
    const indice = items.findIndex((item) => item.dataset.step === paso);
    return indice >= 0 ? `Paso ${indice + 1} de ${items.length}` : '';
  }

  function actualizarSticky() {
    const label = $('stickyCtaLabel');
    const value = $('stickyCtaValue');
    const button = $('stickyCtaBtn');
    if (!label || !value || !button) return;
    if (compraTerminada) {
      label.textContent = 'Pedido registrado';
      value.textContent = 'Tu resultado está listo';
      button.textContent = 'VER RESULTADO';
      button.disabled = false;
      return;
    }
    if (cargando || iniciando) {
      label.textContent = 'Procesando pedido';
      value.textContent = 'No cierres esta página';
      button.textContent = 'PROCESANDO…';
      button.disabled = true;
      return;
    }
    const necesitaId = seleccionado
      ? seleccionado.requiereId === true
      : catalogoBase.some((item) => item.requiereId === true);
    if (necesitaId && !idConfirmado) {
      label.textContent = textoPaso('id');
      value.textContent = config.usaUsuario ? 'Confirma tu usuario de Roblox' : 'Confirma tu ID de jugador';
      button.textContent = config.usaUsuario ? 'CONFIRMAR USUARIO' : 'CONFIRMAR ID';
    } else if (!seleccionado) {
      label.textContent = textoPaso('paquete');
      value.textContent = 'Selecciona tu paquete';
      button.textContent = 'VER PAQUETES';
    } else {
      const pagoListo = $('referencia').value.replace(/\D/g, '').length === 6 && Boolean(file.files?.[0]);
      label.textContent = pagoListo ? 'Listo para confirmar' : `${textoPaso('pago')} · Tu pedido`;
      value.textContent = `${nombreVisible(seleccionado.producto)} · ${moneda(parsearPrecio(seleccionado.precio))}`;
      button.textContent = pagoListo ? 'CONFIRMAR' : 'IR A PAGAR';
    }
    button.disabled = false;
  }

  function actualizarDatosCuenta(lista = catalogoBase) {
    const tienePaquetesConId = lista.some((item) => item.requiereId === true);
    idSection.hidden = !tienePaquetesConId;
    idWrap.hidden = !tienePaquetesConId;
    $('verificarId').hidden = !tienePaquetesConId;
    aceptoIdWrap.hidden = !tienePaquetesConId || config.validaId;
    avisoId.hidden = !tienePaquetesConId || config.validaId;
    $('verificarId').textContent = config.validaId ? 'VERIFICAR ID' : (config.usaUsuario ? 'CONFIRMAR USUARIO' : 'CONFIRMAR ID');
    idInput.placeholder = config.usaUsuario ? 'Escribe tu usuario de Roblox (ej: MiUsuario_123)' : `Escribe tu ID de ${config.nombre}`;
    $('confirmoIdTexto').textContent = config.usaUsuario
      ? 'Confirmo que el usuario de Roblox está escrito correctamente.'
      : `Confirmo que el ID de ${config.nombre} está escrito correctamente.`;
  }

  function actualizarBotonPaso() {
    validarEstado();
  }

  function urlFoto(item) {
    return item.imagen || config.logo;
  }

  function render(lista) {
    if (!Array.isArray(lista) || !lista.length) {
      tarjeta.replaceChildren();
      actualizarDatosCuenta([]);
      mostrar('No hay paquetes publicados con stock en este momento.', 'error');
      return;
    }
    tarjeta.replaceChildren();
    actualizarDatosCuenta(catalogoBase);
    const grupos = new Map();
    lista.forEach((item) => {
      const region = String(item.region || 'GLOBAL').trim().toUpperCase();
      const entrega = item.entregaCodigo ? 'Código digital' : 'Recarga directa';
      const clave = `${entrega}|${region}`;
      if (!grupos.has(clave)) grupos.set(clave, { region, entrega, items: [] });
      grupos.get(clave).items.push(item);
    });

    [...grupos.values()].forEach((grupo, indice) => {
      const detalle = document.createElement('details');
      detalle.className = 'grupo-paquetes';
      detalle.open = indice === 0 || grupo.items.some((item) => item.producto === seleccionado?.producto);
      const cabecera = document.createElement('summary');
      cabecera.className = 'grupo-cabecera';
      const icono = document.createElement('span');
      icono.className = 'grupo-icono';
      const logoGrupo = document.createElement('img');
      logoGrupo.src = config.logo;
      logoGrupo.alt = '';
      logoGrupo.loading = 'lazy';
      icono.append(logoGrupo);
      const textos = document.createElement('span');
      textos.className = 'grupo-textos';
      const tituloGrupo = document.createElement('span');
      tituloGrupo.className = 'grupo-titulo';
      tituloGrupo.textContent = `${grupo.entrega} · ${grupo.region}`;
      const detalleGrupo = document.createElement('span');
      detalleGrupo.className = 'grupo-detalle';
      const minimo = Math.min(...grupo.items.map((item) => parsearPrecio(item.precio)));
      detalleGrupo.textContent = `${grupo.items.length} ${grupo.items.length === 1 ? 'opción' : 'opciones'} · desde ${moneda(minimo)}`;
      textos.append(tituloGrupo, detalleGrupo);
      const flecha = document.createElement('span');
      flecha.className = 'grupo-flecha';
      flecha.setAttribute('aria-hidden', 'true');
      flecha.innerHTML = '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      cabecera.append(icono, textos, flecha);
      const cuerpo = document.createElement('div');
      cuerpo.className = 'grupo-cuerpo';
      const grid = document.createElement('div');
      grid.className = 'catalog-grid';

      grupo.items.forEach((item) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'paquete product-card glass';
        card.dataset.paquete = item.producto;
        card.setAttribute('aria-pressed', String(seleccionado?.producto === item.producto));
        const img = document.createElement('img');
        img.src = urlFoto(item);
        img.alt = '';
        img.loading = 'lazy';
        img.onerror = () => { img.src = config.logo; };
        const detallePaquete = document.createElement('span');
        detallePaquete.className = 'paquete-detalle';
        const label = document.createElement('strong');
        label.textContent = nombreVisible(item.producto);
        const tipo = document.createElement('small');
        tipo.textContent = item.entregaCodigo
          ? 'Código para canjear'
          : (item.region ? `Recarga · ${item.region}` : 'Recarga directa');
        const precio = document.createElement('span');
        precio.className = 'precio';
        precio.textContent = moneda(parsearPrecio(item.precio));
        detallePaquete.append(label, tipo, precio);
        card.append(img, detallePaquete);
        card.addEventListener('click', () => elegir(item));
        grid.append(card);
      });

      cuerpo.append(grid);
      detalle.append(cabecera, cuerpo);
      tarjeta.append(detalle);
    });

    window.catalogoGlobal = lista;
    const recuperado = lista.find((p) => p.producto === seleccionado?.producto);
    if (recuperado) elegido(recuperado);
  }

  function parsearPrecio(valor) {
    if (typeof valor === 'number') return valor;
    const s = String(valor || '').replace(/[^\d,.-]/g, '');
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) return Number(s.replace(/\./g, '').replace(',', '.')) || 0;
    return Number(s.replace(/,/g, '')) || 0;
  }

  function elegir(item) {
    if (cargando || iniciando || compraTerminada) return;
    seleccionado = item;
    document.querySelectorAll('.paquete').forEach((el) => {
      el.setAttribute('aria-pressed', String(el.dataset.paquete === item.producto));
    });
    elegido(item);
  }

  // Modal obligatorio "Antes de continuar" (TikTok Indonesia): sin aceptar no se muestran los datos
  // de pago ni se crea la orden. El flag termsAccepted viaja al servidor y queda en la orden.
  function abrirAdvertencia() {
    const modal = $('advModal');
    if (!modal) { termsAceptado = true; aplicarElegido(seleccionado); return; }
    $('advPaquete').textContent = nombreVisible(seleccionado?.producto || '');
    $('advCheck').checked = false;
    $('advContinuar').disabled = true;
    abrirVentana(modal);
    $('advCheck').focus({ preventScroll: true });
  }
  function cerrarAdvertencia() {
    const modal = $('advModal');
    if (modal) cerrarVentana(modal);
  }
  function elegido(item) {
    seleccionado = item;
    $('resumenPaquete').textContent = nombreVisible(item.producto);
    $('resumenPrecio').textContent = moneda(parsearPrecio(item.precio));
    $('montoPagar').textContent = moneda(parsearPrecio(item.precio));
    if (config.advertencia && !termsAceptado) {
      $('seccionPago').hidden = true;
      abrirAdvertencia();
      return;
    }
    aplicarElegido(item);
  }

  function aplicarElegido(item) {
    seleccionado = item;
    const av = $('avisoSesionCodigo');
    if (item.entregaCodigo && !(window.Sesion && window.Sesion.hay())) mostrarRecomendacionCodigo();
    else if (av) av.hidden = true;
    $('resumenPaquete').textContent = nombreVisible(item.producto);
    $('resumenPrecio').textContent = moneda(parsearPrecio(item.precio));
    $('montoPagar').textContent = moneda(parsearPrecio(item.precio));
    $('seccionPago').hidden = false;
    if (!ocrPrecargado) {
      ocrPrecargado = true;
      window.LectorReferencia?.cargarTesseract().catch(() => {});
    }
    const necesitaId = item.requiereId === true;
    idSection.hidden = !necesitaId;
    idWrap.hidden = !necesitaId;
    $('verificarId').hidden = !necesitaId;
    aceptoIdWrap.hidden = !necesitaId || config.validaId;
    avisoId.hidden = !necesitaId || config.validaId;
    $('avisoCodigo').hidden = necesitaId;
    if (!necesitaId) {
      validacion = null;
      idConfirmado = true;
    } else {
      idConfirmado = Boolean(validacion?.valid && validacion?.verificado);
      if (!idConfirmado) validacion = null;
    }
    $('notaValidacion').textContent = necesitaId
      ? (config.validaId ? 'Comprobaremos el ID antes de tomar tu pago.' : (config.usaUsuario ? 'La recarga se enviará al usuario que escribas; revísalo bien antes de pagar.' : 'La recarga se enviará al ID que escribas; revisa bien los números antes de pagar.'))
      : 'Este paquete se entrega como código digital y no requiere ID de jugador.';
    actualizarPaso('pago');
    actualizarSticky();
    window.Fidelidad?.consultar({});
    validarEstado();
  }

  function validarEstado() {
    const necesitaId = seleccionado?.requiereId === true;
    const hayId = !necesitaId || Boolean(idInput.value.trim());
    const confirmado = !necesitaId || idConfirmado;
    botonComprar.disabled = cargando || iniciando || compraTerminada || !seleccionado || !hayId || !confirmado;
    botonComprar.textContent = compraTerminada ? 'COMPRA COMPLETADA' : (cargando || iniciando ? 'PROCESANDO…' : textoBotonComprar);
    $('btnConfirmarPedido').disabled = cargando || compraTerminada;
    $('btnConfirmarPedido').textContent = compraTerminada ? 'PEDIDO REGISTRADO' : (cargando ? 'PROCESANDO…' : '¡SÍ, ENVIAR!');
    $('btnCancelarConfirmacion').disabled = cargando || compraTerminada;
    actualizarPaso(cargando || compraTerminada ? 'confirmar' : 'pago');
    actualizarSticky();
  }

  async function cargarPrecios() {
    mostrar('Conectando con el catálogo…');
    try {
      const res = await fetch(`/api/juego?juego=${encodeURIComponent(juego)}&accion=precios`);
      const data = await res.json();
      if (!res.ok || data.status !== 'success') throw new Error(data.message || 'No se pudieron leer los precios.');
      catalogoBase = data.catalogo;
      actualizarDatosCuenta(catalogoBase);
      render(data.catalogo);
      if (data.catalogo.length) mostrar('');
      actualizarPaso('paquete');
      actualizarSticky();
    } catch (e) {
      mostrar(e.message || 'No se pudieron cargar los paquetes. Intenta de nuevo.', 'error');
    }
  }

  async function comprobarId() {
    const necesitaId = seleccionado
      ? seleccionado.requiereId === true
      : catalogoBase.some((item) => item.requiereId === true);
    if (!necesitaId) return true;
    const id = idInput.value.trim();
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(id)) {
      idConfirmado = false;
      idStatus.textContent = config.usaUsuario ? 'Escribe un usuario de 3 a 40 letras o números.' : 'Escribe un ID de 3 a 40 letras o números.';
      idStatus.className = 'id-status error';
      actualizarBotonPaso();
      return false;
    }
    if (!config.validaId) {
      if (!aceptoId.checked) {
        idConfirmado = false;
        idStatus.textContent = config.usaUsuario ? 'Confirma que el usuario está escrito correctamente antes de continuar.' : 'Confirma que el ID está escrito correctamente antes de continuar.';
        idStatus.className = 'id-status warning';
        actualizarBotonPaso();
        return false;
      }
      idConfirmado = true;
      validacion = { valid: true, verificado: true };
      idStatus.textContent = `${config.usaUsuario ? 'Usuario confirmado' : 'ID confirmado'}: ${id}`;
      idStatus.className = 'id-status ok';
      actualizarBotonPaso();
      window.Fidelidad?.consultar({ id });
      return true;
    }
    const boton = $('verificarId');
    boton.disabled = true;
    boton.textContent = 'VERIFICANDO…';
    try {
      const res = await fetch(`/api/juego?juego=${encodeURIComponent(juego)}&accion=verificar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
      });
      const data = await res.json();
      validacion = data;
      if (data.verificado && data.valid) {
        idConfirmado = true;
        idStatus.textContent = data.player_name ? `${config.usaUsuario ? 'Usuario confirmado' : 'ID confirmado'}: ${data.player_name}` : (config.usaUsuario ? 'Usuario confirmado.' : 'ID confirmado.');
        idStatus.className = 'id-status ok';
        actualizarBotonPaso();
        window.Fidelidad?.consultar({ id });
        return true;
      }
      idConfirmado = false;
      if (data.verificado && !data.valid) {
        idStatus.textContent = data.message || (config.usaUsuario ? 'No encontramos esta cuenta. Corrige el usuario antes de continuar.' : 'No encontramos esta cuenta. Corrige el ID antes de continuar.');
        idStatus.className = 'id-status error';
        actualizarBotonPaso();
        return false;
      }
      validacion = null;
      idStatus.textContent = config.usaUsuario ? 'No pudimos verificar el usuario. Intenta de nuevo antes de continuar.' : 'No pudimos verificar el ID. Intenta de nuevo antes de continuar.';
      idStatus.className = 'id-status warning';
      actualizarBotonPaso();
      return false;
    } catch {
      validacion = null;
      idConfirmado = false;
      idStatus.textContent = 'No pudimos conectar con el validador. Intenta de nuevo.';
      idStatus.className = 'id-status error';
      actualizarBotonPaso();
      return false;
    } finally {
      boton.disabled = false;
      boton.textContent = config.validaId ? 'VERIFICAR ID' : (config.usaUsuario ? 'CONFIRMAR USUARIO' : 'CONFIRMAR ID');
      validarEstado();
    }
  }

  async function subirComprobante(imagen) {
    if (!imagen) return '';
    if (imagen.size > 4 * 1024 * 1024) throw new Error('El comprobante debe pesar menos de 4 MB.');
    const base64 = await new Promise((resolve, reject) => {
      const lector = new FileReader();
      lector.onload = () => resolve(lector.result);
      lector.onerror = () => reject(new Error('No pudimos leer la imagen del comprobante.'));
      lector.readAsDataURL(imagen);
    });
    try {
      const respuesta = await fetch('/api/subir-imagen', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64, nombre: imagen.name, mimeType: imagen.type }),
      });
      const data = await respuesta.json();
      return data.url || imagen.name;
    } catch {
      return imagen.name;
    }
  }

  let urlVistaPrevia = null;
  let lecturaComprobante = 0;
  let ocrPrecargado = false;

  function marcarPaso(id, completo, numero) {
    const titulo = $(id);
    titulo.classList.toggle('done', completo);
    const circulo = titulo.querySelector('.step-num');
    if (circulo) circulo.textContent = completo ? '✓' : numero;
  }

  async function analizarComprobante() {
    const archivo = file.files?.[0];
    const lectura = ++lecturaComprobante;
    if (urlVistaPrevia) { URL.revokeObjectURL(urlVistaPrevia); urlVistaPrevia = null; }
    if (!archivo || !archivo.type.startsWith('image/')) {
      $('uploadPreview').hidden = true;
      $('uploadPreviewImg').removeAttribute('src');
      $('uploadDrop').hidden = false;
      $('cajaIA').hidden = true;
      $('resultadoIA').hidden = true;
      marcarPaso('stepTitleComprobante', false, '4');
      if (archivo) mostrar('El comprobante debe ser una imagen válida.', 'error');
      actualizarSticky();
      return;
    }

    $('uploadPreviewName').textContent = archivo.name;
    urlVistaPrevia = URL.createObjectURL(archivo);
    $('uploadPreviewImg').src = urlVistaPrevia;
    $('uploadPreview').hidden = false;
    $('uploadDrop').hidden = true;
    $('resultadoIA').hidden = true;
    $('cargandoIA').hidden = false;
    $('cajaIA').hidden = false;
    marcarPaso('stepTitleComprobante', true, '4');
    actualizarPaso('pago');
    actualizarSticky();

    try {
      const referencia = await window.LectorReferencia?.leer(archivo, [pagoBanco?.telefono || '', pagoBanco?.cedula || '']);
      if (lectura !== lecturaComprobante) return;
      if (!referencia) { $('cajaIA').hidden = true; return; }
      $('refIA').textContent = referencia;
      $('referencia').value = referencia;
      $('cargandoIA').hidden = true;
      $('resultadoIA').hidden = false;
      marcarPaso('stepTitleReferencia', true, '5');
      actualizarPaso('pago');
      actualizarSticky();
    } catch {
      if (lectura === lecturaComprobante) $('cajaIA').hidden = true;
    }
  }

  // Los códigos se guardan en el perfil: sin sesión se RECOMIENDA mucho entrar, pero no bloquea la compra.
  function mostrarRecomendacionCodigo() {
    let caja = $('avisoSesionCodigo');
    if (!caja) {
      caja = document.createElement('section');
      caja.id = 'avisoSesionCodigo';
      caja.className = 'checkout';
      caja.innerHTML = '<div class="checkout-card"><p class="warn"><strong>Muy recomendado:</strong> entra con tu cuenta antes de comprar. Este paquete se entrega como <strong>código digital</strong> y con sesión queda guardado en tu perfil por si lo pierdes. Sin cuenta, guarda el código tú mismo en cuanto lo recibas.</p><a class="btn-secondary" style="display:block;text-align:center;text-decoration:none" href="/perfil.html?volver=' + encodeURIComponent(location.pathname + location.search) + '&entrar=1">ENTRAR CON MI CUENTA (RECOMENDADO)</a></div>';
      const pago = $('seccionPago');
      pago.parentNode.insertBefore(caja, pago);
    }
    caja.hidden = false;
  }

  function claveComplemento(pedido) {
    return `${pedido.paquete}\n${pedido.requiereId ? pedido.id : ''}`;
  }

  async function prepararConfirmacion() {
    if (iniciando || cargando || compraTerminada || !seleccionado) return;
    pedidoConfirmado = null;
    iniciando = true;
    validarEstado();
    try {
      if (config.advertencia && !termsAceptado) { abrirAdvertencia(); return; }
      if (!seleccionado.requiereId || !config.validaId) {
        if (!await comprobarId()) return;
      } else if (!validacion?.verificado || !validacion.valid) {
        mostrar(config.usaUsuario ? 'Verifica el usuario antes de continuar.' : 'Verifica el ID antes de continuar.', 'error');
        $('verificarId').focus();
        return;
      }
      const correo = $('correoCliente').value.trim();
      if (!CORREO.test(correo)) {
        mostrar('Escribe un correo válido para recibir tu recibo de compra.', 'error');
        $('correoCliente').focus();
        return;
      }
      const referencia = $('referencia').value.replace(/\D/g, '');
      if (referencia.length !== 6) {
        mostrar('Escribe los últimos 6 dígitos de tu referencia de Pago Móvil.', 'error');
        $('referencia').focus();
        return;
      }
      const imagen = file.files[0];
      if (!imagen || !imagen.type.startsWith('image/')) {
        mostrar('Sube el comprobante (capture) de tu pago en una imagen válida.', 'error');
        $('uploadDrop').scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'center' });
        file.focus({ preventScroll: true });
        return;
      }
      if (imagen.size > 4 * 1024 * 1024) {
        mostrar('El comprobante debe pesar menos de 4 MB.', 'error');
        $('uploadDrop').scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'center' });
        file.focus({ preventScroll: true });
        return;
      }
      // La instantánea nace AL ABRIR el resumen: lo revisado y lo enviado siempre coincide.
      const pedido = {
        paquete: seleccionado.producto,
        precio: parsearPrecio(seleccionado.precio),
        requiereId: seleccionado.requiereId === true,
        entregaCodigo: seleccionado.entregaCodigo === true,
        id: seleccionado.requiereId ? idInput.value.trim() : '',
        referencia,
        telefono: $('telefono').value.trim(),
        email: $('correoCliente').value.trim(),
        confirmoIdNoVerificado: aceptoId.checked,
        termsAccepted: termsAceptado,
        imagen: imagen || null,
        codigoDescuento: descuento?.codigo() || '',
        premioFidelidad: window.Fidelidad?.firma() || '',
        tokenComplemento: '',
      };
      // Un token solo sirve para el MISMO paquete y la MISMA cuenta; nunca se arrastra a otro pedido.
      pedido.tokenComplemento = complementosPendientes.get(claveComplemento(pedido)) || '';
      pedidoConfirmado = pedido;
      $('confirmacionEtiquetaCuenta').textContent = config.usaUsuario ? 'Usuario de Roblox:' : 'ID de Jugador:';
      $('filaConfirmacionCuenta').hidden = !pedido.requiereId;
      $('confirmacionCuenta').textContent = pedido.id;
      $('filaConfirmacionJugador').hidden = !pedido.requiereId;
      $('confirmacionJugador').textContent = validacion?.player_name || 'Sin verificar';
      $('confirmacionPaquete').textContent = nombreVisible(pedido.paquete);
      $('confirmacionEntrega').textContent = pedido.entregaCodigo ? 'Código digital' : 'Recarga directa';
      $('confirmacionMonto').textContent = moneda(pedido.precio);
      $('confirmacionWhatsapp').textContent = pedido.telefono || 'No proporcionado';
      $('confirmacionReferencia').textContent = pedido.referencia;
      const aviso = pedido.entregaCodigo
        ? 'El código se mostrará al confirmar el pago. Guárdalo antes de salir; los códigos digitales no se pueden revertir.'
        : `La recarga se enviará al ${config.usaUsuario ? 'usuario' : 'ID'} indicado. Revísalo con cuidado: una entrega a una cuenta equivocada no se puede revertir.`;
      $('confirmacionAviso').textContent = pedido.tokenComplemento
        ? `Estás completando el pago de este mismo pedido. ${aviso}`
        : aviso;
      abrirVentana(modalConfirmacion);
      $('btnConfirmarPedido').focus({ preventScroll: true });
    } finally {
      iniciando = false;
      validarEstado();
    }
  }

  async function comprar() {
    if (cargando || iniciando || compraTerminada || !pedidoConfirmado) return;
    cargando = true;
    cerrarVentana(modalConfirmacion);
    // Se usa exactamente la instantánea mostrada en el resumen, no los valores actuales del fondo.
    const pedido = pedidoConfirmado;
    pedidoConfirmado = null;
    validarEstado();
    mostrar('Verificando el pago y enviando tu pedido…');
    let urlImagen = '';
    try {
      if (!pedido.tokenComplemento && pedido.imagen) {
        abrirProceso('📄 Adjuntando comprobante en servidor...', 20);
        urlImagen = await subirComprobante(pedido.imagen);
      }
      while (true) {
        const textoVerificacion = pedido.entregaCodigo
          ? '🔍 Verificando pago y conectando a bóveda...'
          : '🔍 Verificando pago y bloqueando referencia...';
        abrirProceso(pedido.tokenComplemento ? '🔍 Verificando el pago complementario...' : textoVerificacion, 45);
        const body = {
          paquete: pedido.paquete,
          id: pedido.requiereId ? pedido.id : '',
          referencia: pedido.referencia,
          telefono: pedido.telefono,
          email: pedido.email,
          ...(!config.validaId && pedido.requiereId && { confirmoIdNoVerificado: pedido.confirmoIdNoVerificado }),
          ...(config.advertencia && { termsAccepted: pedido.termsAccepted }),
          ...(urlImagen && { urlImagen }),
          ...(pedido.codigoDescuento && { codigoDescuento: pedido.codigoDescuento }),
          ...(pedido.premioFidelidad && { premioFidelidad: pedido.premioFidelidad }),
          ...(pedido.tokenComplemento && { tokenComplemento: pedido.tokenComplemento }),
        };
        const res = await fetch(`/api/recargar?juego=${encodeURIComponent(juego)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        const data = await res.json();
        if (data.insuficiente && data.tokenComplemento) {
          complementosPendientes.set(claveComplemento(pedido), data.tokenComplemento);
          cerrarProceso();
          const nuevo = await pedirReferenciaComplemento(data);
          if (nuevo && /^\d{6}$/.test(nuevo.replace(/\D/g, ''))) {
            pedido.referencia = nuevo.replace(/\D/g, '');
            pedido.tokenComplemento = data.tokenComplemento;
            $('referencia').value = pedido.referencia;
            continue;
          }
          $('referencia').value = '';
          mostrar('Tu pago quedó guardado. Paga la diferencia, escribe la nueva referencia y vuelve a confirmar aquí.', 'warning');
          $('referencia').focus();
          return;
        }
        if (data.complementoInvalido) {
          // El complemento venció o ya no existe: la próxima confirmación vuelve al flujo de compra normal.
          complementosPendientes.delete(claveComplemento(pedido));
          mostrarErrorGeneral('❌ COMPLEMENTO NO DISPONIBLE', data.message || 'Este pago por completar ya no está disponible.', 'Vuelve a confirmar para hacer una compra nueva. Si ya pagaste, escribe a soporte antes de repetir cualquier pago.');
          return;
        }
        if (data.status === 'success' && data.code) {
          guardarRecargaLocal(data, pedido.referencia, pedido);
          compraTerminada = true;
          tipoResultado = 'codigo';
          complementosPendientes.delete(claveComplemento(pedido));
          $('textoExito').textContent = data.message || 'Guarda este código para canjearlo. No lo compartas con nadie.';
          $('codigoDigital').textContent = data.code;
          $('copiarCodigo').hidden = false;
          $('resultadoTitulo').textContent = 'Código digital listo';
          $('resultado').hidden = false;
          mostrar(data.message || 'Compra completada.', 'ok');
          actualizarProceso('💎 ¡Bot ejecutándose y asignando PIN...', 75);
          await pausaVisual(250);
          actualizarProceso('🚀 ¡Código listo!', 100);
          await pausaVisual(350);
          return;
        }
        if (data.status === 'success' || data.pendiente || data.solicitudPago) {
          guardarRecargaLocal(data, pedido.referencia, pedido);
          compraTerminada = true;
          tipoResultado = 'proceso';
          complementosPendientes.delete(claveComplemento(pedido));
          $('tituloEnProceso').textContent = data.solicitudPago ? '¡PEDIDO RECIBIDO!' : '¡RECARGA EN PROCESO!';
          $('textoEnProceso').textContent = data.message || 'Tu pago fue verificado. La recarga puede tardar un poco más en reflejarse.';
          $('resultadoTitulo').textContent = data.solicitudPago ? 'Pedido recibido' : 'Pedido en proceso';
          $('codigoDigital').textContent = data.message || 'No pagues de nuevo. Consulta el estado desde el inicio o tu perfil.';
          $('copiarCodigo').hidden = !data.code;
          $('resultado').hidden = false;
          mostrar('Tu solicitud quedó registrada. No vuelvas a pagar la misma referencia.', 'ok');
          actualizarProceso(data.pendiente || data.entrega === 'en_camino' ? '⏳ Tu pedido quedó en proceso' : '✅ ¡Recarga enviada!', 100);
          await pausaVisual(350);
          return;
        }
        mostrarErrorServidor(data);
        return;
      }
    } catch (e) {
      mostrarErrorGeneral('⚠️ ERROR DE CONEXIÓN', 'Tuvimos inconvenientes al conectar con el servidor. Intenta nuevamente.', 'Si el pago ya se descontó, escribe a soporte con tu referencia antes de volver a intentarlo.');
    } finally {
      cerrarProceso();
      cargando = false;
      validarEstado();
      // Tras una compra terminada el botón principal queda bloqueado y el CTA flotante lleva al resultado.
      if (compraTerminada) {
        botonComprar.disabled = true;
        abrirResultado();
      }
    }
  }

  function guardarRecargaLocal(data, referencia, pedido) {
    const estadoRecarga = data.solicitudPago
      ? 'pendiente'
      : data.pendiente || data.entrega === 'en_camino'
        ? 'en_proceso'
        : 'completado';
    window.MisRecargas?.guardar({
      paquete: pedido.paquete,
      cuenta: pedido.requiereId ? pedido.id : '',
      idJugador: pedido.requiereId ? pedido.id : '',
      precio: pedido.precio,
      referencia,
      codigo: data.code || '',
      idPedido: data.idPedido || '',
      estado: estadoRecarga,
      repetible: false,
    });
  }

  idInput.addEventListener('input', () => {
    validacion = null;
    idConfirmado = false;
    idStatus.textContent = '';
    idStatus.className = 'id-status';
    validarEstado();
  });
  aceptoId.addEventListener('change', () => {
    idConfirmado = false;
    validacion = null;
    validarEstado();
  });
  $('verificarId').addEventListener('click', comprobarId);
  botonComprar.addEventListener('click', prepararConfirmacion);
  $('btnCancelarConfirmacion').addEventListener('click', () => {
    if (cargando) return;
    pedidoConfirmado = null;
    cerrarVentana(modalConfirmacion);
    botonComprar.focus({ preventScroll: true });
  });
  $('btnConfirmarPedido').addEventListener('click', comprar);
  $('btnCompletarPago').addEventListener('click', () => {
    const referencia = $('inputRefCompletar').value.replace(/\D/g, '');
    if (!/^\d{6}$/.test(referencia)) {
      $('completarNota').textContent = 'Escribe exactamente los últimos 6 dígitos del nuevo pago.';
      $('inputRefCompletar').focus();
      return;
    }
    resolverComplemento(referencia);
  });
  $('btnCerrarInsuficiente').addEventListener('click', () => resolverComplemento(null));
  $('inputRefCompletar').addEventListener('input', (evento) => {
    evento.target.value = evento.target.value.replace(/\D/g, '').slice(0, 6);
    $('completarNota').textContent = '';
  });
  $('inputRefCompletar').addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter') $('btnCompletarPago').click();
  });
  $('btnCerrarErrorGeneral').addEventListener('click', () => {
    cerrarVentana(modalPagoNoEncontrado);
    botonComprar.scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'center' });
    botonComprar.focus({ preventScroll: true });
  });
  $('btnCerrarEnProceso').addEventListener('click', () => cerrarResultado(modalEnProceso));
  $('btnCerrarExito').addEventListener('click', () => cerrarResultado(modalExitosa));
  $('btnCopiarCodigoExito').addEventListener('click', async () => {
    const boton = $('btnCopiarCodigoExito');
    try {
      await navigator.clipboard.writeText($('codigoExito').textContent);
      boton.textContent = '✓ CÓDIGO COPIADO';
    } catch {
      boton.textContent = 'SELECCIONA Y COPIA EL CÓDIGO';
    }
  });
  modalConfirmacion.addEventListener('click', (evento) => {
    if (evento.target !== modalConfirmacion || cargando) return;
    pedidoConfirmado = null;
    cerrarVentana(modalConfirmacion);
    botonComprar.focus({ preventScroll: true });
  });
  document.addEventListener('keydown', (evento) => {
    if (evento.key !== 'Escape') return;
    if (!modalInsuficiente.hidden) { resolverComplemento(null); return; }
    if (!modalPagoNoEncontrado.hidden) { $('btnCerrarErrorGeneral').click(); return; }
    if (!modalEnProceso.hidden) { cerrarResultado(modalEnProceso); return; }
    if (!modalExitosa.hidden) { cerrarResultado(modalExitosa); return; }
    if (modalConfirmacion.hidden || cargando) return;
    pedidoConfirmado = null;
    cerrarVentana(modalConfirmacion);
    botonComprar.focus({ preventScroll: true });
  });
  $('stickyCtaBtn').addEventListener('click', () => {
    if (compraTerminada) {
      abrirResultado();
      return;
    }
    if (cargando || iniciando) return;
    const necesitaId = seleccionado
      ? seleccionado.requiereId === true
      : catalogoBase.some((item) => item.requiereId === true);
    if (necesitaId && !idConfirmado) {
      idSection.scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'center' });
      idInput.focus({ preventScroll: true });
      return;
    }
    if (!seleccionado) {
      tarjeta.scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'center' });
      return;
    }
    if ($('referencia').value.replace(/\D/g, '').length === 6 && file.files?.[0]) {
      botonComprar.click();
      return;
    }
    if (!file.files?.[0]) {
      $('uploadDrop').scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'center' });
      file.focus({ preventScroll: true });
      return;
    }
    $('seccionPago').scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'start' });
    $('referencia').focus({ preventScroll: true });
  });
  if (config.advertencia) {
    $('advCheck')?.addEventListener('change', () => { $('advContinuar').disabled = !$('advCheck').checked; });
    $('advCancelar')?.addEventListener('click', () => {
      cerrarAdvertencia();
      $('seccionPago').hidden = true;
      mostrar('Compra cancelada. Acepta la advertencia para continuar.', 'warning');
    });
    $('advContinuar')?.addEventListener('click', () => {
      if (!$('advCheck').checked) return;
      termsAceptado = true;
      cerrarAdvertencia();
      aplicarElegido(seleccionado);
    });
    $('advModal')?.addEventListener('click', (e) => {
      if (e.target === $('advModal')) { cerrarAdvertencia(); $('seccionPago').hidden = true; }
    });
  }
  file.addEventListener('change', analizarComprobante);
  $('referencia').addEventListener('input', () => {
    $('referencia').value = $('referencia').value.replace(/\D/g, '').slice(0, 6);
    marcarPaso('stepTitleReferencia', $('referencia').value.length === 6, '5');
    actualizarPaso('pago');
    actualizarSticky();
  });
  $('copiarCodigo').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('codigoDigital').textContent);
      mostrar('Código copiado.', 'ok');
    } catch {
      mostrar('Selecciona el código y cópialo.', 'warning');
    }
  });

  descuento = window.CodigoDescuento?.iniciar({
    juego,
    alAplicar: (items) => render(items),
    alQuitar: () => { if (catalogoBase.length) render(catalogoBase); },
  }) || null;
  window.Fidelidad?.iniciar({
    juego,
    codigoActivo: () => !!descuento?.codigo(),
    dibujar: (items) => render(items || catalogoBase),
  });

  if (window.DatosPago) {
    window.DatosPago.leer().then((data) => {
      if (!data) { $('bancoInfo').textContent = 'No se pudieron cargar los datos de Pago Móvil.'; return; }
      $('bancoInfo').replaceChildren();
      window.DatosPago.selector($('bancoInfo'), data, (cuenta) => {
        pagoBanco = cuenta;
        $('bancoNombre').textContent = cuenta.banco;
        $('bancoTelefono').textContent = cuenta.telefono;
        $('bancoCedula').textContent = cuenta.cedula;
        $('copiarDatosPago').disabled = false;
      });
    });
  }
  $('copiarDatosPago').addEventListener('click', async (evento) => {
    if (!pagoBanco || !seleccionado) return;
    const boton = evento.currentTarget;
    const textoOriginal = boton.textContent;
    const monto = $('resumenPrecio').textContent.trim();
    const todo = `Banco: ${pagoBanco.banco}\nTeléfono: ${pagoBanco.telefono}\nCédula: ${pagoBanco.cedula}\nMonto: ${monto}`;
    try {
      await navigator.clipboard.writeText(todo);
      mostrar('Datos y monto copiados.', 'ok');
      boton.textContent = '✓ Copiado';
      boton.classList.add('copied');
      setTimeout(() => { boton.textContent = textoOriginal; boton.classList.remove('copied'); }, 2500);
    } catch {
      mostrar('No se pudo copiar. Revisa los datos del Pago Móvil en pantalla.', 'warning');
    }
  });

  window.MisRecargas?.iniciar({ juego, nombreJuego: config.nombre });
  cargarPrecios();
})();
