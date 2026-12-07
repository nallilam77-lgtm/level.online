// SUPABASE desde Vercel (sin librería: fetch a la API REST, arranque en frío mínimo).
// Tablas y funciones en supabase/levelup.sql. Variables (.env.example):
//   SUPABASE_URL          https://<proyecto>.supabase.co
//   SUPABASE_SECRET_KEY   llave secreta (sb_secret_… o la service_role vieja): SOLO aquí, salta el RLS
//   SUPABASE_PUBLISHABLE_KEY  llave pública (sb_publishable_… o la anon vieja): la recibe el navegador
// Sin URL o sin llave secreta, supabaseActivo() es false y nada de esto se usa (la tienda sigue igual).
// Ninguna función de aquí debe frenar una recarga: cada llamada tiene tiempo límite y quien la usa
// atrapa el error.
import { waitUntil } from '@vercel/functions';

const TIEMPO_MS = 2500;

const base = () => (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const llaveSecreta = () => (process.env.SUPABASE_SECRET_KEY || '').trim();
const llavePublica = () => (process.env.SUPABASE_PUBLISHABLE_KEY || '').trim();

export const supabaseActivo = () => !!(base() && llaveSecreta());

// Las llaves nuevas (sb_secret_…) van solo en "apikey"; la service_role vieja (JWT) también en Authorization
function cabecerasServidor(extra = {}) {
  const llave = llaveSecreta();
  return { apikey: llave, ...(llave.startsWith('sb_') ? {} : { Authorization: `Bearer ${llave}` }), 'Content-Type': 'application/json', ...extra };
}

function anotarFalloSupabase(ruta, mensaje, codigoHttp = null) {
  const rutaRpc = ruta.split('?')[0];
  if (rutaRpc === '/rest/v1/rpc/registrar_error_runtime') return;
  const fase = rutaRpc.replace(/^\/rest\/v1\//, '').slice(0, 100) || 'peticion';
  try {
    waitUntil(import('./errores-runtime.js').then(({ guardarErrorRuntime }) =>
      guardarErrorRuntime({ endpoint: 'supabase', fase, categoria: 'supabase', codigoHttp, mensaje })
    ).catch(() => {}));
  } catch { /* fuera del contexto de Vercel: conservar el error original */ }
}

async function pedir(ruta, { method = 'GET', body, headers, tiempoMs = TIEMPO_MS } = {}) {
  let respuesta;
  try {
    respuesta = await fetch(base() + ruta, {
      method, headers: cabecerasServidor(headers), signal: AbortSignal.timeout(tiempoMs),
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch (error) {
    anotarFalloSupabase(ruta, error.message);
    throw error;
  }
  const texto = await respuesta.text();
  // Sin el cuerpo completo en el error: podría traer datos del cliente
  if (!respuesta.ok) {
    const error = new Error(`Supabase ${respuesta.status} en ${ruta.split('?')[0]}: ${texto.slice(0, 120)}`);
    if (respuesta.status >= 500 || [401, 403, 404, 429].includes(respuesta.status)) {
      anotarFalloSupabase(ruta, error.message, respuesta.status);
    }
    throw error;
  }
  try {
    return texto ? JSON.parse(texto) : null;
  } catch (error) {
    anotarFalloSupabase(ruta, `Respuesta JSON inválida: ${error.message}`, respuesta.status);
    throw error;
  }
}

const filtro = (campos) => Object.entries(campos).map(([k, v]) => `${k}=eq.${encodeURIComponent(v)}`).join('&');

/** Llama a una función SQL (rpc). */
export const rpc = (funcion, args) => pedir(`/rest/v1/rpc/${funcion}`, { method: 'POST', body: args });

/** Filas de una tabla: leer('fidelidad', { juego, cuenta }, 'recargas,premio'). */
export const leer = (tabla, donde, columnas = '*') => pedir(`/rest/v1/${tabla}?select=${columnas}&${filtro(donde)}`);

/** Filas con un filtro de PostgREST escrito a mano (p. ej. "producto=in.(a,b)"). */
export const leerDonde = (tabla, donde, columnas = '*') => pedir(`/rest/v1/${tabla}?select=${columnas}&${donde}`);

/** Inserta una fila (o la reemplaza si choca con `conflicto`). */
export const guardar = (tabla, fila, conflicto) => pedir(`/rest/v1/${tabla}${conflicto ? `?on_conflict=${conflicto}` : ''}`, {
  method: 'POST', body: fila,
  headers: { Prefer: `${conflicto ? 'resolution=merge-duplicates,' : ''}return=minimal` },
});

/**
 * Cambia las filas que cumplan `donde` (texto de filtro de PostgREST, p. ej. "id_pedido=eq.X&estado=neq.Y").
 * Con `columnas` devuelve las filas cambiadas (solo esas columnas): sirve para saber si cambió alguna.
 */
export const actualizar = (tabla, donde, datos, columnas) => pedir(`/rest/v1/${tabla}?${donde}${columnas ? `&select=${columnas}` : ''}`, {
  method: 'PATCH', body: datos, headers: { Prefer: columnas ? 'return=representation' : 'return=minimal' },
});

/** Borra las filas que cumplan `donde` (texto de filtro de PostgREST, p. ej. "juego=eq.freefire"). */
export const borrar = (tabla, donde) => pedir(`/rest/v1/${tabla}?${donde}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });

/** UUID del cliente dueño de este token de sesión (el que manda la página), o null si no vale. */
export async function usuarioDelToken(token) {
  if (!supabaseActivo() || !/^[A-Za-z0-9._-]{20,4000}$/.test(String(token || ''))) return null;
  try {
    const respuesta = await fetch(`${base()}/auth/v1/user`, {
      headers: { apikey: llavePublica() || llaveSecreta(), Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIEMPO_MS),
    });
    if (!respuesta.ok) return null;
    const usuario = await respuesta.json();
    return /^[0-9a-f-]{36}$/i.test(String(usuario?.id || '')) ? usuario.id : null;
  } catch {
    return null;
  }
}

/** ¿El dueño de este token de sesión es administrador? (es_admin() de supabase/tienda.sql, con SU token) */
export async function esAdminToken(token) {
  if (!supabaseActivo() || !/^[A-Za-z0-9._-]{20,4000}$/.test(String(token || ''))) return false;
  try {
    const respuesta = await fetch(`${base()}/rest/v1/rpc/es_admin`, {
      method: 'POST', body: '{}',
      headers: { apikey: llavePublica() || llaveSecreta(), Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(TIEMPO_MS),
    });
    return respuesta.ok && (await respuesta.json()) === true;
  } catch {
    return false;
  }
}

/** Lo que el navegador necesita para iniciar sesión (todo público). */
export const configuracionPublica = () => (base() && llavePublica() ? { supabaseUrl: base(), supabaseKey: llavePublica() } : {});
