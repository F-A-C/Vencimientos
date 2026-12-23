'use strict';

// Pasa los vencimientos a un calendario propio en Google Calendar, que avisa aunque la app esté cerrada.
// El permiso que se pide alcanza solo a los calendarios creados por esta app, no a los demás de la persona.
//
// Google da el permiso por una hora y hace falta tocar un botón para renovarlo. Mientras dura, los cambios pasan
// solos; después se muestra un aviso con “Actualizar”. En la cuenta se guarda qué calendario es y una huella de
// lo último que se pasó, así todos los dispositivos saben si hay algo pendiente.

const PERMISO_CALENDARIO = 'https://www.googleapis.com/auth/calendar.app.created';
const API_CALENDARIO = 'https://www.googleapis.com/calendar/v3/calendars';
const HORA_AVISO = 9;
const MAX_DIAS_RECORDATORIO = 28; // Google no permite recordatorios con más de 4 semanas

let permisoCalendario = null; // { token, vence, uid }: solo en memoria
let pasando = false;
let relojCalendario = 0;
let reintentarDesde = 0; // después de un error se espera un poco
let pendientePospuesto = '';

// ---------- Qué tiene que haber en el calendario ----------

// Google acepta en los identificadores solo letras de la a a la v y números.
const idEvento = (texto) => `v${[...new TextEncoder().encode(texto)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

function huellaDe(texto) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]; // cyrb53: alcanza para comparar, no es para seguridad
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

function eventosDeseados() {
  const eventos = new Map();
  const usados = new Set();
  const agregar = (id, fecha, resumen, dias, extra = {}) => {
    const hora = String(HORA_AVISO).padStart(2, '0');
    const evento = {
      summary: resumen,
      start: { dateTime: `${fecha}T${hora}:00:00` },
      end: { dateTime: `${fecha}T${hora}:30:00` },
      transparency: 'transparent', // no ocupa la agenda
      reminders: { useDefault: false, overrides: dias.map((d) => ({ method: 'popup', minutes: d * 1440 })) },
      ...extra,
    };
    eventos.set(idEvento(id), { ...evento, huella: huellaDe(JSON.stringify(evento)) });
  };
  // Siempre en el mismo orden, para que todos los dispositivos lleguen a lo mismo.
  const pendientes = items.filter((it) => !it.pagado).sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.id < b.id ? -1 : 1));
  for (const it of pendientes) {
    // El de una serie conserva su lugar al pasar al mes siguiente.
    const id = usados.has(it.serie || it.id) ? it.id : it.serie || it.id;
    usados.add(id);
    const titulo = `${tipoDe(it).icono} ${it.descripcion}`;
    const dias = avisoDe(it);
    agregar(id, it.fecha, titulo, dias > 0 && dias <= MAX_DIAS_RECORDATORIO ? [dias, 0] : [0], {
      description: `${it.notas ? `${it.notas}\n\n` : ''}Creado por Vencimientos: los cambios se hacen en la app.`,
      ...(repeticionSiguiente(it) && !it.siguienteCreado ? { recurrence: [reglaRepeticion(it)] } : {}),
    });
    if (dias > MAX_DIAS_RECORDATORIO) {
      const antes = deISO(it.fecha);
      antes.setDate(antes.getDate() - dias);
      agregar(`${id}|aviso`, aISO(antes), `${titulo}: vence el ${formatoFecha.format(deISO(it.fecha))}`, [0]);
    }
  }
  return eventos;
}

const huellaTotal = (eventos) => huellaDe([...eventos].map(([id, e]) => id + e.huella).join());

// ---------- Hablar con Google ----------

function errorCalendario(texto, codigo) {
  return Object.assign(new Error(texto), { visible: true, codigo });
}

async function pedir(metodo, ruta, cuerpo, intento = 0) {
  if (!permisoVigente()) throw errorCalendario('Venció el permiso de Google. Tocá “Actualizar” para seguir.', 'permiso');
  let r;
  try {
    r = await fetch(`${API_CALENDARIO}${ruta}`, {
      method: metodo,
      headers: { authorization: `Bearer ${permisoCalendario.token}`, ...(cuerpo ? { 'content-type': 'application/json' } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
  } catch {
    throw errorCalendario('No hay conexión con Google Calendar. Probá de nuevo en un rato.', 'red');
  }
  if (r.ok) return r.status === 204 ? null : r.json();
  const { error } = await r.json().catch(() => ({}));
  const motivos = JSON.stringify(error || {});
  if ((r.status === 429 || r.status >= 500 || /rateLimitExceeded/i.test(motivos)) && intento < 4) {
    await new Promise((listo) => { setTimeout(listo, 1000 * 2 ** intento); });
    return pedir(metodo, ruta, cuerpo, intento + 1);
  }
  if (r.status === 401) {
    permisoCalendario = null;
    throw errorCalendario('Venció el permiso de Google. Tocá “Actualizar” para seguir.', 'permiso');
  }
  if (/accessNotConfigured|SERVICE_DISABLED/.test(motivos)) {
    throw errorCalendario('Falta habilitar “Google Calendar API” en tu proyecto de Google. Si recién la habilitaste, esperá unos minutos.', 'api');
  }
  if (r.status === 403 && /insufficient|SCOPE/i.test(motivos)) {
    permisoCalendario = null;
    throw errorCalendario('Falta el permiso para el calendario. Volvé a intentarlo y, si Google muestra una casilla, marcala.', 'permiso');
  }
  throw errorCalendario(`Google Calendar respondió con un error (${r.status}). Probá de nuevo en un rato.`, r.status);
}

const permisoVigente = () => !!permisoCalendario && permisoCalendario.vence > Date.now() && permisoCalendario.uid === usuario?.uid;

// Tiene que llamarse directo desde un clic: abre la ventana de Google.
async function pedirPermiso() {
  if (permisoVigente()) return;
  const google = new fb.GoogleAuthProvider();
  google.addScope(PERMISO_CALENDARIO);
  google.setCustomParameters({ login_hint: usuario.email });
  let resultado;
  try {
    resultado = await fb.reauthenticateWithPopup(usuario, google);
  } catch (error) {
    throw errorCalendario({
      'auth/user-mismatch': `Elegí la misma cuenta con la que entraste a la app: ${usuario.email}.`,
    }[error.code] || ERRORES_CUENTA[error.code] || `Google no dio el permiso (${error.code || error.message}).`, error.code);
  }
  const token = fb.GoogleAuthProvider.credentialFromResult(resultado)?.accessToken;
  if (!token) throw errorCalendario('Google no dio el permiso para el calendario.');
  permisoCalendario = { token, vence: Date.now() + 55 * 60000, uid: usuario.uid };
}

async function crearCalendarioGoogle() {
  const { id } = await pedir('POST', '', { summary: 'Vencimientos', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  guardarCalendario({ id, huella: '' });
  return id;
}

async function leerEventos(calendario) {
  const eventos = new Map();
  let pagina = '';
  do {
    const r = await pedir('GET', `/${encodeURIComponent(calendario)}/events?maxResults=2500&fields=${encodeURIComponent('nextPageToken,items(id,extendedProperties)')}${pagina}`);
    for (const e of r.items || []) eventos.set(e.id, e.extendedProperties?.private?.huella);
    pagina = r.nextPageToken ? `&pageToken=${encodeURIComponent(r.nextPageToken)}` : '';
  } while (pagina);
  return eventos;
}

// Deja el calendario igual a la lista: agrega lo que falta, corrige lo que cambió y saca lo que ya no va.
async function pasarAGoogle() {
  let calendario = calendarioLocal()?.id || await crearCalendarioGoogle();
  let actuales;
  try {
    actuales = await leerEventos(calendario);
  } catch (error) {
    if (![404, 410].includes(error.codigo)) throw error;
    calendario = await crearCalendarioGoogle(); // lo borraron desde Google Calendar
    actuales = new Map();
  }
  const deseados = eventosDeseados();
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const base = `/${encodeURIComponent(calendario)}/events`;
  for (const [id, { huella, ...evento }] of deseados) {
    if (actuales.get(id) === huella) continue;
    const cuerpo = {
      ...evento,
      start: { ...evento.start, timeZone },
      end: { ...evento.end, timeZone },
      status: 'confirmed',
      extendedProperties: { private: { huella } },
    };
    if (actuales.has(id)) await pedir('PUT', `${base}/${id}`, cuerpo);
    else {
      await pedir('POST', base, { id, ...cuerpo }).catch((error) => {
        if (error.codigo !== 409) throw error;
        return pedir('PUT', `${base}/${id}`, cuerpo); // existió y se borró: se recupera
      });
    }
  }
  for (const id of actuales.keys()) {
    if (deseados.has(id)) continue;
    await pedir('DELETE', `${base}/${id}`).catch((error) => { if (![404, 410].includes(error.codigo)) throw error; });
  }
  guardarCalendario({ id: calendario, huella: huellaTotal(deseados) });
}

// ---------- Estado ----------

// { id, huella, modificado }. Con id vacío, se desconectó. Se sincroniza con la cuenta (ver sync.js).
function calendarioLocal() {
  const c = leerObjeto(CLAVE_CALENDARIO);
  return c && typeof c.id === 'string' ? c : null;
}

function guardarCalendario(datos) {
  localStorage.setItem(CLAVE_CALENDARIO, JSON.stringify({ ...datos, modificado: Date.now() }));
  programarSync();
}

const calendarioActivo = () => !!usuario && !remotoElegir && !!calendarioLocal()?.id;

async function actualizarCalendario({ desdeClic = false } = {}) {
  if (pasando) return;
  pasando = true;
  renderCalendarioGoogle();
  try {
    if (desdeClic) {
      await pedirPermiso();
      mensajeCalendario('Pasando los vencimientos a Google Calendar…');
      if (!calendarioLocal()?.id) await sincronizar(); // por si ya se conectó desde otro dispositivo
    }
    await navigator.locks.request('vencimientos-calendario', pasarAGoogle);
    reintentarDesde = 0;
    mensajeCalendario('Listo: tus vencimientos están en Google Calendar.');
  } catch (error) {
    reintentarDesde = Date.now() + 120000;
    if (!error.visible) console.error('No se pudo actualizar Google Calendar', error);
    mensajeCalendario(error.visible ? error.message : 'No se pudo actualizar Google Calendar.', true);
    if (desdeClic && !$('#dialogo-avisos').open) $('#dialogo-avisos').showModal();
  } finally {
    pasando = false;
    renderCalendarioGoogle();
  }
}

async function desconectarCalendario() {
  if (pasando || !confirm('Se borra el calendario “Vencimientos” de Google, con sus avisos. Tus vencimientos quedan en la app. ¿Seguir?')) return;
  pasando = true;
  renderCalendarioGoogle();
  try {
    await pedirPermiso();
    await pedir('DELETE', `/${encodeURIComponent(calendarioLocal().id)}`).catch((error) => { if (![404, 410].includes(error.codigo)) throw error; });
    guardarCalendario({ id: '', huella: '' });
    mensajeCalendario('Desconectado. Se borró el calendario de Google.');
  } catch (error) {
    mensajeCalendario(error.visible ? error.message : 'No se pudo desconectar.', true);
  } finally {
    pasando = false;
    renderCalendarioGoogle();
  }
}

// ---------- Pantalla ----------

function mensajeCalendario(texto, error = false) {
  $('#gcal-mensaje').textContent = texto;
  $('#gcal-mensaje').hidden = !texto;
  $('#gcal-mensaje').classList.toggle('es-error', error);
}

function renderCalendarioGoogle() {
  const activo = calendarioActivo();
  const huella = activo ? huellaTotal(eventosDeseados()) : '';
  const pendiente = activo && huella !== calendarioLocal().huella;
  $('#gcal').hidden = !FIREBASE_CONFIG;
  $('#gcal-estado').textContent = !usuario ? 'Para usarlo, primero iniciá sesión con Google en la app.'
    : pasando ? 'Actualizando…'
      : !activo ? 'Crea un calendario “Vencimientos” en tu Google Calendar, que te avisa aunque la app esté cerrada. La app no puede ver ni cambiar tus otros calendarios.'
        : pendiente ? 'Hay cambios que todavía no pasaron a Google Calendar.' : 'Conectado y al día.';
  $('#btn-gcal').hidden = !usuario || !!remotoElegir;
  $('#btn-gcal').textContent = activo ? 'Actualizar ahora' : 'Conectar Google Calendar';
  $('#btn-gcal').disabled = pasando;
  $('#btn-gcal-desconectar').hidden = !activo;
  $('#btn-gcal-desconectar').disabled = pasando;
  $('#aviso-gcal').hidden = !pendiente || pasando || permisoVigente() || pendientePospuesto === huella;
  $('#aviso-gcal').dataset.huella = huella;
  clearTimeout(relojCalendario);
  if (pendiente && !pasando && permisoVigente()) relojCalendario = setTimeout(actualizarCalendario, Math.max(3000, reintentarDesde - Date.now()));
}

$('#btn-gcal').addEventListener('click', () => actualizarCalendario({ desdeClic: true }));
$('#btn-gcal-desconectar').addEventListener('click', desconectarCalendario);
$('#btn-aviso-gcal').addEventListener('click', () => actualizarCalendario({ desdeClic: true }));
$('#btn-aviso-gcal-despues').addEventListener('click', () => {
  pendientePospuesto = $('#aviso-gcal').dataset.huella;
  renderCalendarioGoogle();
});
$('#btn-avisos').addEventListener('click', () => mensajeCalendario(''));
alRenderizar = renderCalendarioGoogle;
renderCalendarioGoogle();
