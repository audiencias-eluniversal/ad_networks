/**
 * Punto de entrada. ejecutarTodo() es la que correrá el trigger diario.
 * Las funciones probar_* sirven para correr una sola fuente desde el editor.
 * Credenciales: Configuración del proyecto → Propiedades del script (nunca en el código).
 */

function ejecutarTodo() {
  ejecutar_(Object.keys(FUENTES));
}

function ejecutar_(nombres, pruebas) {
  BASE_PRUEBAS_ACTIVA = !!pruebas;
  const f = calcularFechas();
  console.log('Rango %s -> %s | fuentes: %s | destino: %s', f.inicio, f.ayer, nombres.join(', '),
    pruebas ? 'PRUEBAS (' + BASE_PRUEBAS + ')' : prop('ONEDRIVE_BASE'));
  const resultados = []; // { nombre, ok, error?, segundos }
  // Apps Script corta a los 6 min: no empezar una fuente nueva después de 4,5 min, para alcanzar a
  // guardar el resumen y avisar.
  const inicio = Date.now();
  for (const n of nombres) {
    if (Date.now() - inicio > 270 * 1000) {
      console.error('SIN TIEMPO: %s no se ejecutó', n);
      resultados.push({ nombre: n, ok: false, error: 'no se ejecutó por falta de tiempo', segundos: 0 });
      continue;
    }
    const t = Date.now();
    // Cada fuente va en su propio try/catch: si una falla, las demás siguen.
    try {
      (FUENTES[n] || FUENTES_INACTIVAS[n])(f);
      console.log('OK %s', n);
      resultados.push({ nombre: n, ok: true, segundos: Math.round((Date.now() - t) / 1000) });
    } catch (e) {
      console.error('FALLÓ %s: %s', n, e && e.stack || e);
      resultados.push({ nombre: n, ok: false, error: String(e && e.message || e), segundos: Math.round((Date.now() - t) / 1000) });
    }
  }
  const fallidas = resultados.filter((r) => !r.ok).map((r) => r.nombre + ': ' + r.error);
  const resumen = (nombres.length - fallidas.length) + ' OK, ' + fallidas.length + ' fallidas';
  PropertiesService.getScriptProperties().setProperty('ULTIMA_EJECUCION',
    JSON.stringify({ fecha: new Date().toISOString(), resumen: resumen, fallidas: fallidas }));
  console.log('Resumen: ' + resumen);
  // Solo la corrida diaria envía el correo; las probar_* no.
  if (!pruebas) enviarResumen_(resultados, f, Math.round((Date.now() - inicio) / 1000));
  // Lanzar error hace que Google envíe su correo de "falla de ejecución" cuando corre por trigger.
  if (fallidas.length) throw new Error('Fuentes fallidas:\n' + fallidas.join('\n'));
}

/**
 * Arma asunto y cuerpo del correo de seguimiento (función pura, sin servicios de Google).
 * OK:    ✅ Ad Networks OK – 9/9 fuentes actualizadas (2026-11-28)
 * Falla: ❌ Ad Networks: 2 errores – meta, momagic (7/9 OK, 2026-11-28)
 */
function armarResumen_(resultados, f, segundos, hoy, prefijo) {
  const fallos = resultados.filter((r) => !r.ok);
  const total = resultados.length;
  const p = prefijo || '';
  const asunto = fallos.length
    ? p + '❌ Ad Networks: ' + fallos.length + (fallos.length === 1 ? ' error' : ' errores') + ' – ' +
      fallos.map((r) => r.nombre).join(', ') + ' (' + (total - fallos.length) + '/' + total + ' OK, ' + hoy + ')'
    : p + '✅ Ad Networks OK – ' + total + '/' + total + ' fuentes actualizadas (' + hoy + ')';
  const lineas = resultados.map((r) => r.ok
    ? '✔ ' + r.nombre + ' (' + r.segundos + ' s)'
    : '✘ ' + r.nombre + ' (' + r.segundos + ' s): ' + String(r.error).replace(/\s+/g, ' ').slice(0, 300));
  const cuerpo = [
    'Ad Networks – corrida del ' + hoy,
    'Datos: ' + f.inicio + ' → ' + f.ayer + ' | Duración: ' + segundos + ' s',
    '',
  ].concat(lineas, fallos.length
    ? ['', 'Las fuentes con ✘ conservan el archivo anterior en OneDrive; las demás se actualizaron.']
    : []).join('\n');
  return { asunto: asunto, cuerpo: cuerpo };
}

/**
 * Envía el correo de seguimiento a la propiedad del script CORREO_RESUMEN (si no existe, no envía).
 * Nunca debe romper la corrida: cualquier error de envío solo se registra.
 */
function enviarResumen_(resultados, f, segundos, prefijo) {
  try {
    const destino = prop('CORREO_RESUMEN', '');
    if (!destino) {
      console.warn('CORREO_RESUMEN no está configurada: no se envía el correo de seguimiento');
      return;
    }
    const hoy = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    const m = armarResumen_(resultados, f, segundos, hoy, prefijo);
    GmailApp.sendEmail(destino, m.asunto, m.cuerpo, { name: 'Ad Networks' });
    console.log('Correo de seguimiento enviado: %s', m.asunto);
  } catch (e) {
    console.error('No se pudo enviar el correo de seguimiento: %s', e && e.message || e);
  }
}

/**
 * Prueba del correo con resultados simulados sobre las fuentes REALES (las de FUENTES): envía dos mensajes de
 * ejemplo, uno con todas OK y otro donde meta y momagic "fallan". No corre fuentes ni escribe en OneDrive.
 */
function probar_resumen() {
  const f = calcularFechas();
  const nombres = Object.keys(FUENTES);
  const ok = (n) => ({ nombre: n, ok: true, segundos: 3 });
  enviarResumen_(nombres.map(ok), f, 30, '[PRUEBA] ');
  const simulados = {
    meta: 'Meta insights total: Error validating access token (code 190)',
    momagic: 'no se ejecutó por falta de tiempo',
  };
  enviarResumen_(nombres.map((n) => simulados[n]
    ? { nombre: n, ok: false, error: simulados[n], segundos: 2 }
    : ok(n)), f, 35, '[PRUEBA] ');
}

/**
 * Paso a producción (se puede correr más de una vez sin duplicar nada):
 * apunta ONEDRIVE_BASE a la carpeta real y deja UN solo activador diario de ejecutarTodo a las ~7:30.
 */
function pasarAProduccion() {
  PropertiesService.getScriptProperties().setProperty('ONEDRIVE_BASE', 'Fuentes_Datos/Publicidad/Ad_Networks');
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'ejecutarTodo')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('ejecutarTodo').timeBased().everyDays(1).atHour(7).nearMinute(30)
    .inTimezone(TZ).create();
  console.log('ONEDRIVE_BASE = %s | activador diario de ejecutarTodo creado (~7:30 %s)',
    prop('ONEDRIVE_BASE'), TZ);
}

function probar_trm() { ejecutar_(['trm'], true); }
function probar_seedtag() { ejecutar_(['seedtag'], true); }
function probar_membrana() { ejecutar_(['membrana'], true); }
function probar_teads() { ejecutar_(['teads'], true); }
function probar_adx() { ejecutar_(['adx'], true); }
function probar_adkaora() { ejecutar_(['adkaora'], true); }
function probar_refinery89() { ejecutar_(['refinery89'], true); }
function probar_meta() { ejecutar_(['meta'], true); }
function probar_momagic() { ejecutar_(['momagic'], true); }
function probar_nano() { ejecutar_(['nano'], true); }
function probar_mgid() { ejecutar_(['mgid'], true); }
function probar_taboola() { ejecutar_(['taboola'], true); } // Taboola desactivada: solo prueba manual
