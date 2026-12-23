'use strict';

// Sincronización opcional entre dispositivos con una cuenta de Firebase.
// Los datos siempre están también en este navegador: sin conexión la app funciona igual y sincroniza al volver.
//
// Se guarda la "base": la lista tal como quedó en la última sincronización. Comparándola con la lista de este
// dispositivo y con la de la cuenta se sabe qué cambió en cada lado, y se combinan los cambios (ver fusionar).

const CLAVE_SYNC = 'vencimientos.sync'; // { uid, base }
const MAX_COPIAS_AUTO = 30; // una por día con cambios; las más viejas se borran
const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
// Subir si cambia el formato de lo que se guarda en la cuenta: las apps más viejas dejan de sincronizar
// hasta actualizarse, en lugar de perder los datos que no conocen. 2: monto en dólares aparte.
// 3: cuotas, empresa y presupuesto. 4: además, el calendario de Google (solo si se conectó).
// 5: además, ingresos y cotizaciones (solo si se cargaron).
const ESQUEMA = 5;

const ERRORES_CUENTA = {
  'auth/invalid-credential': 'El correo o la contraseña no son correctos.',
  'auth/wrong-password': 'El correo o la contraseña no son correctos.',
  'auth/user-not-found': 'El correo o la contraseña no son correctos.',
  'auth/invalid-email': 'El correo no es válido.',
  'auth/email-already-in-use': 'Ya hay una cuenta con ese correo. Tocá “Entrar”.',
  'auth/weak-password': 'La contraseña es muy corta: usá 8 caracteres o más.',
  'auth/password-does-not-meet-requirements': 'La contraseña no cumple los requisitos: probá una más larga.',
  'auth/too-many-requests': 'Hubo demasiados intentos. Esperá unos minutos y probá de nuevo.',
  'auth/popup-blocked': 'El navegador bloqueó la ventana de Google. Permití las ventanas emergentes y probá de nuevo.',
  'auth/popup-closed-by-user': 'Se cerró la ventana de Google sin terminar.',
  'auth/cancelled-popup-request': 'Se cerró la ventana de Google sin terminar.',
  'auth/unauthorized-domain': 'Falta autorizar esta dirección en Firebase (Authentication > Configuración > Dominios autorizados).',
  'auth/network-request-failed': 'No hay conexión a internet.',
  'auth/admin-restricted-operation': 'No se pueden crear cuentas nuevas en esta app.',
  'auth/operation-not-allowed': 'Esta forma de entrar no está habilitada.',
};

let fb = null; // funciones de Firebase, una vez cargadas
let usuario = null;
let remotoElegir = null; // lista de la cuenta mientras se elige qué hacer la primera vez
let ultimoRemoto = null; // último texto visto en la cuenta, para no repetir trabajo
let dejarDeEscuchar = null;
let sincronizando = false;
let otraVez = false;
let relojSync = 0;
let estadoSync = { texto: '', error: false };
let copiasSinPermiso = false; // faltan publicar las reglas nuevas

// ---------- Datos ----------

function infoSync() {
  const info = leerObjeto(CLAVE_SYNC);
  return info && typeof info.uid === 'string' && Array.isArray(info.base)
    ? { uid: info.uid, base: info.base.map(normalizar).filter(Boolean) } : null;
}

function guardarInfoSync(uid, base) {
  localStorage.setItem(CLAVE_SYNC, JSON.stringify({ uid, base }));
}

function mismaLista(a, b) {
  const deB = new Map(b.map((x) => [x.id, x]));
  return a.length === b.length && a.every((x) => mismoContenido(x, deB.get(x.id)));
}

function documento() {
  return fb.doc(fb.db, 'usuarios', usuario.uid);
}

// Lista guardada en la cuenta, o null si todavía no hay nada. Si no se entiende, da error para no pisarla.
function leerRemoto(copia) {
  if (!copia.exists()) return null;
  const d = copia.data();
  if (d.esquema > ESQUEMA) throw Object.assign(new Error('esquema'), { code: 'app/esquema' });
  const lista = JSON.parse(d.datos);
  if (!Array.isArray(lista)) throw new Error('formato');
  return lista.map(normalizar).filter(Boolean);
}

// Presupuesto de este dispositivo tal como se guarda en la cuenta, o null si nunca se puso.
function presupuestoLocal() {
  const p = leerObjeto(CLAVE_PRESUPUESTO);
  if (!p || (!p.modificado && !p.ARS && !p.USD)) return null;
  // Los anteriores a la versión 16 no tienen la hora: valen menos que cualquier cambio nuevo.
  const [ingresos, cotizaciones] = [valoresPorMes('ingresos'), valoresPorMes('cotizaciones')];
  return {
    ARS: Number(p.ARS) || 0,
    USD: Number(p.USD) || 0,
    modificado: Number(p.modificado) || 1,
    ...(Object.keys(ingresos).length ? { ingresos } : {}),
    ...(Object.keys(cotizaciones).length ? { cotizaciones } : {}),
  };
}

// Para datos únicos, como el presupuesto: queda el más nuevo.
function elegirNuevo(mio, suyo) {
  const subir = !!mio && !(suyo?.modificado >= mio.modificado);
  return { subir, valor: (subir ? mio : suyo) || null };
}

// ---------- Sincronizar ----------

function programarSync(espera = 400) {
  if (!usuario || infoSync()?.uid !== usuario.uid) return;
  clearTimeout(relojSync);
  relojSync = setTimeout(sincronizar, espera);
}

async function sincronizar() {
  if (!usuario) return;
  if (sincronizando) {
    otraVez = true;
    return;
  }
  sincronizando = true;
  otraVez = false;
  ponerEstado('Sincronizando…');
  try {
    // Una sola pestaña por vez.
    await navigator.locks.request('vencimientos-sync', combinarConLaCuenta);
    ponerEstado(`Sincronizado a las ${new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}.`);
  } catch (error) {
    errorSync(error);
  } finally {
    sincronizando = false;
  }
  if (otraVez) programarSync();
}

async function combinarConLaCuenta() {
  const { uid } = usuario;
  const info = infoSync();
  if (info?.uid !== uid) return;
  const local = cargar();
  const { combinada, presupuesto, calendario } = await fb.runTransaction(fb.db, async (t) => {
    const copia = await t.get(documento());
    const remoto = leerRemoto(copia);
    const p = elegirNuevo(presupuestoLocal(), copia.data()?.presupuesto);
    const c = elegirNuevo(calendarioLocal(), copia.data()?.calendario);
    // Si la cuenta está vacía se vuelve a subir todo, en lugar de tomarlo como que se borró.
    const lista = remoto ? fusionar(info.base, local, remoto) : local;
    if (!remoto || p.subir || c.subir || !mismaLista(lista, remoto)) {
      t.set(documento(), {
        datos: JSON.stringify(lista),
        presupuesto: p.valor,
        ...(c.valor ? { calendario: c.valor } : {}),
        esquema: p.valor?.ingresos || p.valor?.cotizaciones ? ESQUEMA : c.valor ? 4 : 3,
        actualizado: fb.serverTimestamp(),
      });
    }
    return { combinada: lista, presupuesto: p.valor, calendario: c.valor };
  });
  if (usuario?.uid !== uid || infoSync()?.uid !== uid) return; // se cerró la sesión mientras tanto
  if (presupuesto && presupuesto.modificado >= (presupuestoLocal()?.modificado || 0)) {
    const antes = JSON.stringify(presupuestoLocal());
    guardarPresupuesto({ ARS: Number(presupuesto.ARS) || 0, USD: Number(presupuesto.USD) || 0, modificado: presupuesto.modificado,
      ingresos: presupuesto.ingresos, cotizaciones: presupuesto.cotizaciones });
    if (JSON.stringify(presupuestoLocal()) !== antes) render();
  }
  if (calendario && calendario.modificado >= (calendarioLocal()?.modificado || 0)) {
    localStorage.setItem(CLAVE_CALENDARIO, JSON.stringify(calendario));
  }
  // Puede haber cambios hechos durante la espera: se conservan y se suben en la próxima vuelta.
  const actual = cargar();
  const final = fusionar(local, actual, combinada);
  reemplazarItems(final);
  guardarInfoSync(uid, combinada);
  if (!mismaLista(final, combinada)) otraVez = true;
  guardarCopiaAuto(combinada).catch(errorCopiaAuto); // si falla, la sincronización ya quedó hecha
  alRenderizar?.();
}

// Guarda la lista que viene de la cuenta sin marcarla como un cambio de este dispositivo.
function reemplazarItems(lista) {
  if (mismaLista(lista, cargar())) return;
  items = lista;
  localStorage.setItem(CLAVE, JSON.stringify(items));
  guardarInfoCopia({ cambios: true });
  render();
}

// ---------- Copias automáticas ----------

const carpetaCopias = () => fb.collection(fb.db, 'usuarios', usuario.uid, 'copias');

// Deja en la cuenta una copia por día, con la lista como quedó tras el último cambio de ese día.
async function guardarCopiaAuto(lista) {
  if (!lista.length) return; // una lista vacía no reemplaza una copia buena
  const { uid } = usuario;
  const datos = JSON.stringify(lista);
  const [dia, huella] = [hoyISO(), huellaDe(datos)];
  const ultima = leerObjeto(CLAVE_COPIA_AUTO);
  if (ultima?.uid === uid && ultima.huella === huella) return;
  const carpeta = carpetaCopias();
  await fb.setDoc(fb.doc(carpeta, dia), { datos, cantidad: lista.length, guardada: fb.serverTimestamp() });
  if (usuario?.uid !== uid) return;
  copiasSinPermiso = false;
  localStorage.setItem(CLAVE_COPIA_AUTO, JSON.stringify({ uid, dia, huella }));
  renderRecordatorioCopia();
  renderCuenta();
  if (ultima?.uid === uid && ultima.dia === dia) return;
  const dias = (await fb.getDocsFromServer(carpeta)).docs.map((d) => d.id).sort().reverse();
  for (const viejo of dias.slice(MAX_COPIAS_AUTO)) await fb.deleteDoc(fb.doc(carpeta, viejo));
}

function errorCopiaAuto(error) {
  if (error.code === 'permission-denied') copiasSinPermiso = true;
  else console.error('No se pudo guardar la copia automática', error);
  renderCuenta();
}

async function verCopiasAuto() {
  const boton = $('#btn-copias-auto');
  boton.disabled = true;
  mensajeCopia('');
  try {
    const { docs } = await fb.getDocsFromServer(carpetaCopias());
    const lista = $('#copias-auto-lista');
    lista.replaceChildren(...docs.sort((a, b) => b.id.localeCompare(a.id)).map((d) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-ghost';
      b.textContent = `${formatoFecha.format(deISO(d.id))} · ${plural(d.data().cantidad, 'vencimiento', 'vencimientos')}`;
      b.addEventListener('click', () => {
        try {
          mostrarCopia(leerCopia(d.data().datos), `La copia del ${formatoFecha.format(deISO(d.id))}`);
        } catch {
          mensajeCopia('Esa copia no se puede leer. No se cambió nada.', true);
        }
      });
      return b;
    }));
    lista.hidden = false;
    if (!docs.length) mensajeCopia('Todavía no hay copias automáticas.');
  } catch (error) {
    mensajeCopia(error.code === 'permission-denied'
      ? 'Falta publicar las reglas nuevas en Firebase. Se copian desde ☁️ Cuenta.' : 'No se pudieron consultar las copias. Revisá tu conexión a internet.', true);
  } finally {
    boton.disabled = false;
  }
}

// Las reglas de firestore.rules, con el identificador de esta cuenta ya puesto.
async function copiarReglas() {
  try {
    const r = await fetch('firestore.rules', { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    const reglas = (await r.text()).replace('IDENTIFICADOR_DE_TU_CUENTA', usuario.uid);
    if (!reglas.includes(usuario.uid)) throw new Error('reglas');
    await navigator.clipboard.writeText(reglas);
    mensajeCuenta('Reglas copiadas. Pegalas en Firebase, en Firestore Database → Reglas, en lugar de las que están, y tocá Publicar.');
  } catch (error) {
    console.error('No se pudieron copiar las reglas', error);
    mensajeCuenta('No se pudieron copiar las reglas. Revisá tu conexión y probá de nuevo.', true);
  }
}

function escuchar() {
  dejarDeEscuchar?.();
  dejarDeEscuchar = fb.onSnapshot(documento(), (copia) => {
    const texto = JSON.stringify([copia.data()?.datos, copia.data()?.presupuesto?.modificado, copia.data()?.calendario?.modificado]);
    if (copia.metadata.fromCache || copia.metadata.hasPendingWrites || texto === ultimoRemoto) return;
    ultimoRemoto = texto;
    programarSync(0);
  }, errorSync);
}

// ---------- Cuenta ----------

async function cargarFirebase() {
  if (fb) return fb;
  const [app, auth, firestore] = await Promise.all(
    ['app', 'auth', 'firestore'].map((m) => import(`${FIREBASE_SDK}/firebase-${m}.js`)),
  );
  if (fb) return fb;
  const { emuladores, ...config } = FIREBASE_CONFIG; // "emuladores" se usa solo en las pruebas
  const instancia = app.initializeApp(config);
  fb = { ...auth, ...firestore, auth: auth.getAuth(instancia), db: firestore.getFirestore(instancia) };
  if (emuladores) {
    fb.connectAuthEmulator(fb.auth, `http://127.0.0.1:${emuladores.auth}`, { disableWarnings: true });
    fb.connectFirestoreEmulator(fb.db, '127.0.0.1', emuladores.firestore);
  }
  fb.auth.languageCode = 'es';
  fb.onAuthStateChanged(fb.auth, (u) => alCambiarUsuario(u).catch(errorSync));
  return fb;
}

async function alCambiarUsuario(nuevo) {
  usuario = nuevo;
  remotoElegir = null;
  ultimoRemoto = null;
  dejarDeEscuchar?.();
  dejarDeEscuchar = null;
  ponerEstado('');
  if (!usuario) return;
  // Si la lista de este navegador se perdió, no hay que tomarlo como que se borró todo.
  if (infoSync()?.uid === usuario.uid && localStorage.getItem(CLAVE) !== null) {
    escuchar();
    await sincronizar();
    return;
  }
  await prepararPrimeraVez();
}

// Primera vez en este dispositivo: si ya había vencimientos cargados, se pregunta qué hacer con ellos.
async function prepararPrimeraVez() {
  const { uid } = usuario;
  ponerEstado('Consultando tu cuenta…');
  const remoto = leerRemoto(await fb.getDocFromServer(documento())) || [];
  if (usuario?.uid !== uid) return;
  if (!items.length || mismaLista(items, remoto)) {
    await empezarSync([]);
    return;
  }
  remotoElegir = remoto;
  ponerEstado('');
  if (!$('#dialogo-cuenta').open) $('#dialogo-cuenta').showModal();
}

async function empezarSync(base) {
  remotoElegir = null;
  if (localStorage.getItem(CLAVE) === null) localStorage.setItem(CLAVE, '[]');
  guardarInfoSync(usuario.uid, base);
  escuchar();
  await sincronizar();
}

async function elegirPrimeraVez(modo) {
  descargarCopia();
  // Tomar la lista local como base equivale a decir que no tiene cambios propios: queda la de la cuenta.
  await empezarSync(modo === 'cuenta' ? cargar() : []);
}

async function cerrarSesion() {
  const borrar = $('#cuenta-borrar').checked;
  const info = infoSync();
  if (borrar && info && !mismaLista(cargar(), info.base)) {
    mensajeCuenta('Hay cambios que todavía no se subieron. Sincronizá antes de borrar los datos de este dispositivo.', true);
    return;
  }
  localStorage.removeItem(CLAVE_SYNC);
  localStorage.removeItem(CLAVE_COPIA_AUTO);
  localStorage.removeItem(CLAVE_CALENDARIO); // es de la cuenta: vuelve al entrar de nuevo
  if (borrar) {
    localStorage.removeItem(CLAVE);
    localStorage.removeItem(CLAVE_ANTERIOR);
    localStorage.removeItem(CLAVE_PRESUPUESTO);
    items = [];
    ocultarDeshacer();
    render();
  }
  await fb.signOut(fb.auth);
  mensajeCuenta(borrar ? 'Sesión cerrada. Se borraron los datos de este dispositivo; siguen en tu cuenta.'
    : 'Sesión cerrada. Los vencimientos quedaron en este dispositivo, sin sincronizar.');
}

async function entrar(accion) {
  const correo = $('#cuenta-correo').value.trim();
  const clave = $('#cuenta-clave').value;
  if (accion !== 'google' && (!correo || (accion !== 'olvide' && !clave))) {
    mensajeCuenta(accion === 'olvide' ? 'Escribí tu correo y volvé a tocar “Olvidé mi contraseña”.' : 'Completá el correo y la contraseña.', true);
    return;
  }
  if (accion === 'crear' && clave.length < 8) {
    mensajeCuenta(ERRORES_CUENTA['auth/weak-password'], true);
    return;
  }
  const botones = document.querySelectorAll('#cuenta-entrar button');
  botones.forEach((b) => { b.disabled = true; });
  mensajeCuenta('Un momento…');
  try {
    await cargarFirebase();
    if (accion === 'olvide') {
      await fb.sendPasswordResetEmail(fb.auth, correo);
      mensajeCuenta('Si hay una cuenta con ese correo, te llega un mensaje para cambiar la contraseña. Revisá también el correo no deseado.');
      return;
    }
    if (accion === 'google') {
      const google = new fb.GoogleAuthProvider();
      google.setCustomParameters({ prompt: 'select_account' });
      await fb.signInWithPopup(fb.auth, google);
    } else await (accion === 'crear' ? fb.createUserWithEmailAndPassword : fb.signInWithEmailAndPassword)(fb.auth, correo, clave);
    $('#cuenta-clave').value = '';
    mensajeCuenta('');
  } catch (error) {
    mensajeCuenta(ERRORES_CUENTA[error.code] || (fb ? `No se pudo completar (${error.code || error.message}).` : 'No se pudo conectar. Revisá tu conexión a internet.'), true);
  } finally {
    botones.forEach((b) => { b.disabled = false; });
  }
}

// ---------- Pantalla ----------

function ponerEstado(texto, error = false) {
  estadoSync = { texto, error };
  renderCuenta();
}

function errorSync(error) {
  const sinConexion = !navigator.onLine || ['unavailable', 'deadline-exceeded'].includes(error.code);
  if (!sinConexion) console.error('No se pudo sincronizar', error);
  ponerEstado({
    'app/esquema': 'Esta app es más vieja que la de tus otros dispositivos. Actualizala para seguir sincronizando.',
    'permission-denied': 'Esta cuenta no tiene permiso para usar la app. Entrá con la cuenta dueña o revisá las reglas de Firestore.',
    'resource-exhausted': 'Se llegó al límite gratuito de hoy. Se vuelve a intentar más tarde.',
  }[error.code] || (sinConexion ? 'Sin conexión. Los cambios se suben cuando vuelva.' : 'No se pudo sincronizar. Tus datos siguen en este dispositivo.'), true);
}

function mensajeCuenta(texto, error = false) {
  const p = $('#cuenta-mensaje');
  p.textContent = texto;
  p.hidden = !texto;
  p.classList.toggle('es-error', error);
}

function renderCuenta() {
  alRenderizar?.();
  const elegir = usuario && remotoElegir;
  $('#btn-cuenta').textContent = !usuario ? 'Iniciar sesión' : estadoSync.error || elegir ? '⚠️ Cuenta' : '☁️ Cuenta';
  $('#cuenta-entrar').hidden = !!usuario;
  $('#cuenta-elegir').hidden = !elegir;
  $('#cuenta-activa').hidden = !usuario || !!elegir;
  $('#cuenta-usuario').textContent = usuario?.email || '';
  $('#cuenta-estado').textContent = estadoSync.texto;
  $('#copias-auto').hidden = !usuario || !!elegir;
  if (!usuario) {
    $('#copias-auto-lista').hidden = true;
    $('#copias-auto-lista').replaceChildren();
  }
  const auto = leerObjeto(CLAVE_COPIA_AUTO);
  $('#cuenta-copias').textContent = copiasSinPermiso ? '⚠️ Las copias automáticas todavía no funcionan: faltan publicar las reglas nuevas en Firebase.'
    : auto ? `Última copia automática: ${formatoFecha.format(deISO(auto.dia))}.` : '';
  $('#pie-datos').textContent = usuario && !elegir ? 'Los datos se guardan en este dispositivo y en tu cuenta.' : 'Los datos se guardan solo en este navegador.';
  if (!elegir) return;
  const enCuenta = remotoElegir.length;
  $('#cuenta-elegir-texto').textContent = enCuenta
    ? `Este dispositivo tiene ${plural(items.length, 'vencimiento', 'vencimientos')} y tu cuenta tiene ${enCuenta}. ¿Qué querés hacer?`
    : `Tu cuenta está vacía. Se van a subir ${plural(items.length, 'vencimiento', 'vencimientos')} de este dispositivo.`;
  $('#btn-cuenta-juntar').textContent = enCuenta ? 'Juntar los dos' : 'Subir a mi cuenta';
  $('#btn-cuenta-remoto').hidden = !enCuenta;
  $('#cuenta-elegir-ayuda').textContent = enCuenta
    ? 'Antes se descarga una copia de los de este dispositivo. Si cargaste lo mismo a mano en los dos lados, al juntar va a aparecer repetido.'
    : 'Antes se descarga una copia de seguridad.';
}

if (FIREBASE_CONFIG) {
  $('#btn-cuenta').hidden = false;
  $('#btn-cuenta').addEventListener('click', () => {
    mensajeCuenta('');
    $('#cuenta-borrar').checked = false;
    renderCuenta();
    $('#dialogo-cuenta').showModal();
    // Se carga antes de tocar “Continuar con Google”: si no, el navegador puede bloquear la ventana.
    cargarFirebase().catch(() => {});
  });
  $('#btn-cerrar-cuenta').addEventListener('click', () => $('#dialogo-cuenta').close());
  $('#cuenta-entrar').addEventListener('submit', (ev) => {
    ev.preventDefault();
    entrar('entrar');
  });
  $('#btn-crear-cuenta').addEventListener('click', () => entrar('crear'));
  $('#btn-google').addEventListener('click', () => entrar('google'));
  $('#btn-olvide').addEventListener('click', () => entrar('olvide'));
  $('#btn-cuenta-juntar').addEventListener('click', () => elegirPrimeraVez('juntar').catch(errorSync));
  $('#btn-cuenta-remoto').addEventListener('click', () => elegirPrimeraVez('cuenta').catch(errorSync));
  $('#btn-cuenta-cancelar').addEventListener('click', () => fb.signOut(fb.auth));
  $('#btn-copiar-reglas').addEventListener('click', copiarReglas);
  $('#btn-copias-auto').addEventListener('click', verCopiasAuto);
  $('#btn-copia').addEventListener('click', () => { $('#copias-auto-lista').hidden = true; });
  $('#btn-sincronizar').addEventListener('click', () => reintentarSync());
  $('#btn-cerrar-sesion').addEventListener('click', () => cerrarSesion().catch(errorSync));

  alGuardar = () => programarSync();
  window.addEventListener('online', () => reintentarSync());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && estadoSync.error) reintentarSync();
  });
  setInterval(() => { if (estadoSync.error) reintentarSync(); }, 60000);

  // Firebase se carga solo si este dispositivo ya usa una cuenta.
  if (leerObjeto(CLAVE_SYNC)) reintentarSync();
  renderCuenta();
}

function reintentarSync() {
  if (!fb) {
    if (leerObjeto(CLAVE_SYNC)) cargarFirebase().catch(() => ponerEstado('Sin conexión. Los cambios se suben cuando vuelva.', true));
  } else if (usuario && !remotoElegir) {
    if (infoSync()?.uid !== usuario.uid) alCambiarUsuario(usuario).catch(errorSync);
    else {
      if (estadoSync.error) escuchar();
      sincronizar();
    }
  }
}
