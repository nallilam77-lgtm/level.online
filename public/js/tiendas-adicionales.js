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
  const nombreVisible = (valor) => String(valor || '')
    .replace(/^(?:C\?digo|Código)\s+(?:\?|·|[-–])\s*(\d+)\s+TOKENS$/i, 'Código · $1 Tokens');
  const tarjeta = $('productos');
  const estado = $('estado');
  const botonComprar = $('comprar');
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
  let compraTerminada = false;
  let complementoPendiente = '';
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

  function mostrar(texto, tipo = '') {
    estado.textContent = texto;
    estado.className = `mensaje ${tipo}`.trim();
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

  function actualizarSticky() {
    const label = $('stickyCtaLabel');
    const value = $('stickyCtaValue');
    const button = $('stickyCtaBtn');
    if (!label || !value || !button) return;
    const necesitaId = seleccionado
      ? seleccionado.requiereId === true
      : catalogoBase.some((item) => item.requiereId === true);
    if (necesitaId && !idConfirmado) {
      label.textContent = 'Paso 1 de 4';
      value.textContent = config.usaUsuario ? 'Confirma tu usuario de Roblox' : 'Confirma tu ID de jugador';
      button.textContent = config.usaUsuario ? 'CONFIRMAR USUARIO' : 'CONFIRMAR ID';
    } else if (!seleccionado) {
      label.textContent = 'Paso 2 de 4';
      value.textContent = 'Selecciona tu paquete';
      button.textContent = 'VER PAQUETES';
    } else {
      const referenciaLista = $('referencia').value.replace(/\D/g, '').length === 5;
      label.textContent = referenciaLista ? 'Listo para confirmar' : 'Paso 3 de 4 · Tu pedido';
      value.textContent = `${nombreVisible(seleccionado.producto)} · ${moneda(parsearPrecio(seleccionado.precio))}`;
      button.textContent = referenciaLista ? 'CONFIRMAR' : 'IR A PAGAR';
    }
    button.disabled = cargando;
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
    modal.hidden = false;
    document.body.classList.add('modal-abierto');
    $('advCheck').focus({ preventScroll: true });
  }
  function cerrarAdvertencia() {
    const modal = $('advModal');
    if (modal) modal.hidden = true;
    document.body.classList.remove('modal-abierto');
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
    botonComprar.disabled = cargando || compraTerminada || !seleccionado || !hayId || !confirmado;
    actualizarPaso(cargando ? 'confirmar' : 'pago');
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

  async function comprar(extra = {}) {
    if (cargando || compraTerminada || !seleccionado) return;
    if (config.advertencia && !termsAceptado) { abrirAdvertencia(); return; }
    if (!seleccionado.requiereId || !config.validaId) {
      if (!await comprobarId()) return;
    } else if (!validacion?.verificado || !validacion.valid) {
      mostrar(config.usaUsuario ? 'Verifica el usuario antes de continuar.' : 'Verifica el ID antes de continuar.', 'error');
      return;
    }
    const referencia = $('referencia').value.replace(/\D/g, '');
    if (referencia.length !== 5) {
      mostrar('Escribe los últimos 5 dígitos de tu referencia de Pago Móvil.', 'error');
      $('referencia').focus();
      return;
    }
    cargando = true;
    actualizarPaso('confirmar');
    validarEstado();
    mostrar('Verificando el pago y enviando tu pedido…');
    try {
      const urlImagen = await subirComprobante(file.files[0]);
      const tokenComplemento = extra.tokenComplemento || complementoPendiente;
      const body = {
        paquete: seleccionado.producto,
        id: seleccionado.requiereId ? idInput.value.trim() : '',
        referencia,
        telefono: $('telefono').value.trim(),
        ...(!config.validaId && seleccionado.requiereId && { confirmoIdNoVerificado: aceptoId.checked }),
        ...(config.advertencia && { termsAccepted: termsAceptado }),
        ...(urlImagen && { urlImagen }),
        ...(descuento?.codigo() && { codigoDescuento: descuento.codigo() }),
        ...(window.Fidelidad?.firma() && { premioFidelidad: window.Fidelidad.firma() }),
        ...(tokenComplemento && { tokenComplemento }),
      };
      const res = await fetch(`/api/recargar?juego=${encodeURIComponent(juego)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json();
      if (data.insuficiente && data.tokenComplemento) {
        complementoPendiente = data.tokenComplemento;
        const nuevo = prompt(`Pago incompleto. Faltan ${moneda(data.faltante)}. Escribe los últimos 5 dígitos del pago complementario cuando lo realices:`);
        if (nuevo && /^\d{5}$/.test(nuevo.replace(/\D/g, ''))) {
          $('referencia').value = nuevo.replace(/\D/g, '');
          cargando = false;
          return await comprar({ tokenComplemento: data.tokenComplemento });
        }
        $('referencia').value = '';
        mostrar('Tu pago quedó guardado. Paga la diferencia, escribe la nueva referencia y vuelve a confirmar aquí.', 'warning');
        $('referencia').focus();
        return;
      }
      if (data.status === 'success' && data.code) {
        guardarRecargaLocal(data, referencia);
        compraTerminada = true;
        complementoPendiente = '';
        $('codigoDigital').textContent = data.code;
        $('copiarCodigo').hidden = false;
        $('resultadoTitulo').textContent = 'Código digital listo';
        $('resultado').hidden = false;
        mostrar(data.message || 'Compra completada.', 'ok');
        actualizarPaso('confirmar');
        return;
      }
      if (data.status === 'success' || data.pendiente || data.solicitudPago) {
        guardarRecargaLocal(data, referencia);
        compraTerminada = true;
        complementoPendiente = '';
        $('resultadoTitulo').textContent = data.solicitudPago ? 'Pedido recibido' : 'Pedido en proceso';
        $('codigoDigital').textContent = data.message || 'No pagues de nuevo. Consulta el estado desde el inicio o tu perfil.';
        $('copiarCodigo').hidden = !data.code;
        $('resultado').hidden = false;
        mostrar('Tu solicitud quedó registrada. No vuelvas a pagar la misma referencia.', 'ok');
        return;
      }
      mostrar(data.message || 'No pudimos procesar el pedido. Si pagaste, contacta soporte antes de intentarlo otra vez.', 'error');
      $('estado').scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'center' });
    } catch (e) {
      mostrar(e.message || 'No pudimos enviar el pedido. Si pagaste, contacta soporte antes de intentarlo otra vez.', 'error');
      $('estado').scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'center' });
    } finally {
      cargando = false;
      validarEstado();
      // Tras una compra terminada el botón queda bloqueado (no se puede reintentar la misma referencia)
      // y se lleva la vista al resultado para que el cliente vea el código o el estado.
      if (compraTerminada) {
        botonComprar.disabled = true;
        $('resultado').scrollIntoView({ behavior: document.documentElement.classList.contains('ligero') ? 'auto' : 'smooth', block: 'center' });
      }
    }
  }

  function guardarRecargaLocal(data, referencia) {
    const estadoRecarga = data.solicitudPago
      ? 'pendiente'
      : data.pendiente || data.entrega === 'en_camino'
        ? 'en_proceso'
        : 'completado';
    window.MisRecargas?.guardar({
      paquete: seleccionado.producto,
      cuenta: seleccionado.requiereId ? idInput.value.trim() : '',
      idJugador: seleccionado.requiereId ? idInput.value.trim() : '',
      precio: parsearPrecio(seleccionado.precio),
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
  botonComprar.addEventListener('click', () => comprar());
  $('stickyCtaBtn').addEventListener('click', () => {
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
    if ($('referencia').value.replace(/\D/g, '').length === 5) {
      botonComprar.click();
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
  file.addEventListener('change', () => {
    const archivo = file.files?.[0];
    if (!archivo) {
      $('uploadPreview').hidden = true;
      $('uploadDrop').hidden = false;
      return;
    }
    $('uploadPreviewName').textContent = archivo.name;
    $('uploadPreview').hidden = false;
    $('uploadDrop').hidden = true;
  });
  $('referencia').addEventListener('input', () => {
    $('referencia').value = $('referencia').value.replace(/\D/g, '').slice(0, 5);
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
