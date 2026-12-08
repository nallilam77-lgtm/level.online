// Helpers de fecha para reglas comerciales basadas en el día civil de Venezuela.
const formatoDia = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Caracas',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function diaVE(valor = new Date()) {
  const fecha = valor instanceof Date ? valor : new Date(valor);
  if (!Number.isFinite(fecha.getTime())) return '';
  const partes = Object.fromEntries(formatoDia.formatToParts(fecha).map((p) => [p.type, p.value]));
  return `${partes.year}-${partes.month}-${partes.day}`;
}

export function esHoyVE(valor) {
  return Boolean(valor) && diaVE(valor) === diaVE(new Date());
}

// Venezuela permanece en UTC-4. Devuelve el inicio del día local como instante UTC.
export function inicioDiaVE(valor = new Date()) {
  const dia = diaVE(valor);
  return dia ? new Date(`${dia}T00:00:00-04:00`).toISOString() : new Date().toISOString();
}
