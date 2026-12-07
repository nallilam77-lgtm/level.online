// Visor común para las imágenes privadas adjuntas en los chats de soporte.
(function () {
  let visor = null;
  let focoAnterior = null;
  let overflowAnterior = '';

  function cerrar() {
    if (!visor || visor.hidden) return;
    visor.hidden = true;
    document.documentElement.style.overflow = overflowAnterior;
    if (focoAnterior && typeof focoAnterior.focus === 'function') focoAnterior.focus({ preventScroll: true });
    focoAnterior = null;
  }

  function crear() {
    if (visor) return visor;
    visor = document.createElement('div');
    visor.className = 'visor-imagen';
    visor.hidden = true;
    visor.setAttribute('role', 'dialog');
    visor.setAttribute('aria-modal', 'true');
    visor.setAttribute('aria-label', 'Visor de imagen adjunta');
    visor.innerHTML = `
      <div class="visor-imagen-barra">
        <a class="visor-imagen-nueva" id="visorImagenNueva" target="_blank" rel="noopener noreferrer">Abrir en pestaña nueva</a>
        <button class="visor-imagen-cerrar" id="visorImagenCerrar" type="button" aria-label="Cerrar visor">Cerrar</button>
      </div>
      <div class="visor-imagen-area">
        <img class="visor-imagen-foto" id="visorImagenFoto" alt="">
        <p class="visor-imagen-error" id="visorImagenError" role="status" hidden>No se pudo cargar la imagen. Cierra y vuelve a abrir la conversación para actualizarla.</p>
      </div>`;
    document.body.appendChild(visor);

    visor.querySelector('#visorImagenCerrar').addEventListener('click', cerrar);
    visor.addEventListener('click', (evento) => {
      if (evento.target === visor || evento.target === visor.querySelector('.visor-imagen-area')) cerrar();
    });
    document.addEventListener('keydown', (evento) => {
      if (evento.key === 'Escape') cerrar();
    });

    return visor;
  }

  function abrir(origen, alt = '') {
    let url;
    try {
      url = new URL(String(origen || ''), location.href);
    } catch (error) {
      return;
    }
    if (url.protocol !== 'https:' && url.origin !== location.origin) return;

    const dialogo = crear();
    const foto = dialogo.querySelector('#visorImagenFoto');
    const error = dialogo.querySelector('#visorImagenError');
    const nueva = dialogo.querySelector('#visorImagenNueva');
    focoAnterior = document.activeElement;
    overflowAnterior = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    foto.hidden = false;
    error.hidden = true;
    foto.alt = alt || 'Imagen adjunta ampliada';
    foto.onerror = () => { foto.hidden = true; error.hidden = false; };
    foto.onload = () => { foto.hidden = false; error.hidden = true; };
    foto.src = url.toString();
    nueva.href = url.toString();
    dialogo.hidden = false;
    dialogo.querySelector('#visorImagenCerrar').focus({ preventScroll: true });
  }

  window.LevelUpVisorImagen = Object.freeze({ abrir, cerrar });
})();
