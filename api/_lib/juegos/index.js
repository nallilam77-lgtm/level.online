// Juegos con tienda. Lista cerrada: el nombre llega del cliente (?juego=...), así que solo
// se acepta una clave propia de este objeto (nada de "__proto__", "constructor"...).
// Carga diferida: cada petición solo carga el módulo de su juego (menos arranque en frío) y un
// error en un módulo no afecta a los otros. Las rutas van escritas tal cual para que Vercel
// incluya todos los archivos en el paquete de la función.
const JUEGOS = {
  freefire: () => import('./freefire.js'),
  bloodstrike: () => import('./bloodstrike.js'),
  roblox: () => import('./roblox.js'),
  mobilelegends: () => import('./mobilelegends.js'),
  // Gift Cards (Steam US/Global, Xbox, Game Pass, iTunes, Google Play, Disney): códigos de Central One
  giftcards: () => import('./giftcards.js'),
  // Catálogo de recargas directas de Central One con interfaz y validación compartidas.
  arenabreakout: () => import('./centralone-nuevos.js'),
  arenabreakoutinfinite: () => import('./centralone-nuevos.js'),
  pubgmobile: () => import('./centralone-nuevos.js'),
  honorofkings: () => import('./centralone-nuevos.js'),
  monsterhunteroutlanders: () => import('./centralone-nuevos.js'),
  farlight: () => import('./centralone-nuevos.js'),
  marvelrivals: () => import('./centralone-nuevos.js'),
  lordsmobile: () => import('./centralone-nuevos.js'),
  robloxid: () => import('./centralone-nuevos.js'),
  tiktok: () => import('./centralone-nuevos.js'),
  // Recargas manuales: los tres comparten módulo y hoja (apps-script/manuales.gs)
  fcmobile: () => import('./manuales.js'),
  codmobile: () => import('./manuales.js'),
  clashroyale: () => import('./manuales.js'),
};

// Devuelve el módulo del juego, o null si el nombre no es válido
export async function cargarJuego(nombre) {
  if (typeof nombre !== 'string' || !Object.hasOwn(JUEGOS, nombre)) return null;
  return JUEGOS[nombre]();
}
