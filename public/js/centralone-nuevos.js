// Tiendas nuevas de Central One. La página solo recibe nombres, precios e imágenes;
// nunca recibe product_id ni llaves del proveedor.
(function () {
  const CONFIG = {
    arenabreakout: { nombre: 'Arena Breakout', zona: 'ARENA BREAKOUT', arte: '/arena%20breakout.jpg', logo: '/img/juegos/arenabreakout.png', validaId: false },
    arenabreakoutinfinite: { nombre: 'Arena Breakout Infinite', zona: 'ARENA BREAKOUT INFINITE', arte: '/Arena%20Breakout%20Infinite.jpg', logo: '/img/juegos/arenabreakoutinfinite.png', validaId: false },
    pubgmobile: { nombre: 'PUBG Mobile', zona: 'BATTLEGROUNDS MOBILE', arte: '/pubg.jpg', logo: '/img/juegos/pubgmovile.png', validaId: true },
    honorofkings: { nombre: 'Honor of Kings', zona: 'HONOR OF KINGS', arte: '/Honor%20of%20Kings.jpg', logo: '/img/juegos/honorofking.png', validaId: false },
    monsterhunteroutlanders: { nombre: 'Monster Hunter Outlanders', zona: 'MONSTER HUNTER OUTLANDERS', arte: '/Monster%20Hunter%20Outlanders.jpg', logo: '/img/juegos/monsterhunteroutlanders.png', validaId: false },
    farlight: { nombre: 'Farlight 84', zona: 'FARLIGHT 84', arte: '/Farlight%20.jpg', logo: '/img/juegos/farlight.png', validaId: false },
    marvelrivals: { nombre: 'Marvel Rivals', zona: 'MARVEL RIVALS', arte: '/Marvel%20Rivals.jpg', logo: '/img/juegos/marvelrivals.png', validaId: false },
    lordsmobile: { nombre: 'Lords Mobile', zona: 'LORDS MOBILE', arte: '/Lords%20Mobile.jpg', logo: '/img/juegos/lordsmobile.png', validaId: false },
  };
  const juego = document.body.dataset.juego;
  const config = CONFIG[juego];
  if (!config) return;

  const $ = (id) => document.getElementById(id);
  const moneda = (n) => `${Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs`;
  const tarjeta = $('productos');
  const estado = $('estado');
  const botonComprar = $('comprar');
  const idInput = $('idJugador');
  const idWrap = $('grupoId');
  const avisoId = $('avisoId');
  const aceptoId = $('confirmoIdCheck');
  const aceptoIdWrap = $('confirmoId');
  const file = $('comprobante');
  let catalogoBase = [];
  let seleccionado = null;
  let pagoBanco = null;
  let descuento = null;
  let cargando = false;
  let validacion = null;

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
      : 'Elige tu paquete y recibe la recarga en tu cuenta.';
  arte.style.backgroundImage = `linear-gradient(90deg, var(--bg-deep), transparent 70%), url("${config.arte}")`;
  logo.src = config.logo;
  logo.alt = `${config.nombre} — Level Up`;

  function mostrar(texto, tipo = '') {
    estado.textContent = texto;
    estado.className = `mensaje ${tipo}`.trim();
  }

  function urlFoto(item) {
    return item.imagen || config.logo;
  }

  function render(lista) {
    if (!Array.isArray(lista) || !lista.length) {
      tarjeta.replaceChildren();
      mostrar('No hay paquetes publicados con stock en este momento.', 'error');
      return;
    }
    tarjeta.replaceChildren();
    lista.forEach((item) => {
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
      const detalle = document.createElement('span');
      detalle.className = 'paquete-detalle';
      const label = document.createElement('strong');
      label.textContent = item.producto;
      const region = document.createElement('small');
      region.textContent = item.entregaCodigo
        ? 'Código digital'
        : (item.region ? `Recarga · ${item.region}` : 'Recarga directa');
      const precio = document.createElement('span');
      precio.className = 'precio price-text';
      precio.textContent = moneda(parsearPrecio(item.precio));
      detalle.append(label, region, precio);
      card.append(img, detalle);
      card.addEventListener('click', () => elegir(item));
      tarjeta.append(card);
    });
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

  function elegido(item) {
    seleccionado = item;
    $('resumenPaquete').textContent = item.producto;
    $('resumenPrecio').textContent = moneda(parsearPrecio(item.precio));
    $('seccionPago').hidden = false;
    const necesitaId = item.requiereId === true;
    idWrap.hidden = !necesitaId;
    $('verificarId').hidden = !necesitaId || !config.validaId;
    aceptoIdWrap.hidden = !necesitaId || config.validaId;
    $('confirmoIdTexto').textContent = `Entiendo que Central One no puede validar el ID de ${config.nombre}. Lo revisaré cuidadosamente antes de pagar.`;
    avisoId.hidden = !necesitaId || config.validaId;
    $('avisoCodigo').hidden = necesitaId;
    if (!necesitaId) {
      idInput.value = '';
      validacion = { valid: true, verificado: true };
    } else {
      validacion = null;
    }
    $('notaValidacion').textContent = necesitaId
      ? (config.validaId ? 'Verificaremos el ID antes de tomar tu pago.' : 'La recarga se enviará al ID que escribas; la API de Central One no ofrece validación para este juego.')
      : 'Este paquete se entrega como código digital y no requiere ID de jugador.';
    window.Fidelidad?.consultar({});
    validarEstado();
  }

  function validarEstado() {
    const hayId = !seleccionado?.requiereId || Boolean(idInput.value.trim());
    const avisoConfirmado = !seleccionado?.requiereId || config.validaId || aceptoId.checked;
    const validado = !config.validaId || !seleccionado?.requiereId || validacion?.verificado === true && validacion.valid === true;
    botonComprar.disabled = cargando || !seleccionado || !hayId || !avisoConfirmado || !validado;
  }

  async function cargarPrecios() {
    mostrar('Conectando con el catálogo…');
    try {
      const res = await fetch(`/api/juego?juego=${encodeURIComponent(juego)}&accion=precios`);
      const data = await res.json();
      if (!res.ok || data.status !== 'success') throw new Error(data.message || 'No se pudieron leer los precios.');
      catalogoBase = data.catalogo;
      render(data.catalogo);
    } catch (e) {
      mostrar(e.message || 'No se pudieron cargar los paquetes. Intenta de nuevo.', 'error');
    }
  }

  async function comprobarId() {
    if (!seleccionado?.requiereId) return true;
    const id = idInput.value.trim();
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(id)) {
      mostrar('Escribe un ID de 3 a 40 letras o números.', 'error');
      return false;
    }
    if (!config.validaId) {
      mostrar('Central One no puede comprobar este ID. Revisa que esté bien escrito y confirma para continuar.', 'warning');
      return aceptoId.checked;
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
        mostrar(data.player_name ? `ID verificado: ${data.player_name}` : 'ID verificado por Central One.', 'ok');
        window.Fidelidad?.consultar({});
        return true;
      }
      if (data.verificado && !data.valid) {
        mostrar(data.message || 'No encontramos esta cuenta. Corrige el ID antes de pagar.', 'error');
        return false;
      }
      validacion = null;
      mostrar('No pudimos verificar el ID. No continúes hasta poder confirmarlo.', 'warning');
      return false;
    } catch {
      validacion = null;
      mostrar('No pudimos conectar con el validador. Intenta de nuevo.', 'error');
      return false;
    } finally {
      boton.disabled = false;
      boton.textContent = 'VERIFICAR ID';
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

  async function comprar(extra = {}) {
    if (cargando || !seleccionado) return;
    if (!seleccionado.requiereId || !config.validaId) {
      if (!await comprobarId()) return;
    } else if (!validacion?.verificado || !validacion.valid) {
      mostrar('Verifica el ID antes de continuar.', 'error');
      return;
    }
    const referencia = $('referencia').value.replace(/\D/g, '');
    if (referencia.length !== 5) {
      mostrar('Escribe los últimos 5 dígitos de tu referencia de Pago Móvil.', 'error');
      $('referencia').focus();
      return;
    }
    cargando = true;
    validarEstado();
    mostrar('Verificando el pago y enviando tu pedido…');
    try {
      const urlImagen = await subirComprobante(file.files[0]);
      const body = {
        paquete: seleccionado.producto,
        id: seleccionado.requiereId ? idInput.value.trim() : '',
        referencia,
        telefono: $('telefono').value.trim(),
        ...(!config.validaId && seleccionado.requiereId && { confirmoIdNoVerificado: aceptoId.checked }),
        ...(urlImagen && { urlImagen }),
        ...(descuento?.codigo() && { codigoDescuento: descuento.codigo() }),
        ...(window.Fidelidad?.firma() && { premioFidelidad: window.Fidelidad.firma() }),
        ...(extra.tokenComplemento && { tokenComplemento: extra.tokenComplemento }),
      };
      const res = await fetch(`/api/recargar?juego=${encodeURIComponent(juego)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json();
      if (data.insuficiente && data.tokenComplemento) {
        const nuevo = prompt(`Pago incompleto. Faltan ${moneda(data.faltante)}. Escribe los últimos 5 dígitos del pago complementario cuando lo realices:`);
        if (nuevo && /^\d{5}$/.test(nuevo.replace(/\D/g, ''))) {
          $('referencia').value = nuevo.replace(/\D/g, '');
          return await comprar({ tokenComplemento: data.tokenComplemento });
        }
        mostrar(data.message || 'Tu pago quedó guardado para completar después.', 'warning');
        return;
      }
      if (data.status === 'success' && data.code) {
        $('codigoDigital').textContent = data.code;
        $('resultadoTitulo').textContent = 'Código digital listo';
        $('resultado').hidden = false;
        mostrar(data.message || 'Compra completada.', 'ok');
        return;
      }
      if (data.status === 'success' || data.pendiente || data.solicitudPago) {
        $('resultadoTitulo').textContent = data.solicitudPago ? 'Pedido recibido' : 'Pedido en proceso';
        $('codigoDigital').textContent = data.message || 'No pagues de nuevo. Consulta el estado desde el inicio o tu perfil.';
        $('resultado').hidden = false;
        mostrar('Tu solicitud quedó registrada. No vuelvas a pagar la misma referencia.', 'ok');
        return;
      }
      mostrar(data.message || 'No pudimos procesar el pedido. Si pagaste, contacta soporte antes de intentarlo otra vez.', 'error');
    } catch (e) {
      mostrar(e.message || 'No pudimos enviar el pedido. Si pagaste, contacta soporte antes de intentarlo otra vez.', 'error');
    } finally {
      cargando = false;
      validarEstado();
    }
  }

  idInput.addEventListener('input', () => {
    validacion = null;
    validarEstado();
  });
  aceptoId.addEventListener('change', validarEstado);
  $('verificarId').addEventListener('click', comprobarId);
  botonComprar.addEventListener('click', () => comprar());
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
      });
    });
  }
  $('copiarTelefono').addEventListener('click', async () => {
    if (!pagoBanco?.telefono) return;
    try { await navigator.clipboard.writeText(pagoBanco.telefono); mostrar('Teléfono copiado.', 'ok'); } catch { /* sin clipboard */ }
  });
  $('copiarCedula').addEventListener('click', async () => {
    if (!pagoBanco?.cedula) return;
    try { await navigator.clipboard.writeText(pagoBanco.cedula); mostrar('Cédula copiada.', 'ok'); } catch { /* sin clipboard */ }
  });

  cargarPrecios();
})();
