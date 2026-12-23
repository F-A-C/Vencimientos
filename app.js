'use strict';

// Número de versión: sumale 1 en cada publicación. Las apps abiertas lo comparan para avisar que hay una nueva.
const VERSION = 19;
const PAGINA_PUBLICADA = 'https://f-a-c.github.io/Vencimientos/';

const CLAVE = 'vencimientos.v1';
const CLAVE_COPIA = 'vencimientos.copia';       // cuándo se hizo la última copia y si hubo cambios después
const CLAVE_COPIA_AUTO = 'vencimientos.copiaAuto'; // última copia automática en la cuenta: { uid, dia, huella }
const CLAVE_ANTERIOR = 'vencimientos.anterior'; // datos previos a la última restauración, para deshacerla
const CLAVE_AVISOS = 'vencimientos.avisos';     // si los avisos están activos y qué se avisó de cada vencimiento
const CLAVE_VISTA = 'vencimientos.vista';       // 'lista', 'calendario' o 'gastos'
const CLAVE_CALENDARIO = 'vencimientos.gcal'; // calendario de Google que creó la app
const CLAVE_PRESUPUESTO = 'vencimientos.presupuesto'; // monto por mes de cada moneda
const SEGUNDOS_DESHACER = 10;
const MINUTOS_ENTRE_REVISIONES = 30;
const DIAS_ENTRE_COPIAS = 30;
const DIAS_POSPONER_COPIA = 7;

// Cada tipo define qué se hace al resolverlo y con cuántos días de anticipación avisar.
const TIPOS = {
  factura:     { nombre: 'Factura / servicio', icono: '🧾', accion: 'pago',       aviso: 7 },
  tarjeta:     { nombre: 'Tarjeta de crédito', icono: '💳', accion: 'pago',       aviso: 7 },
  impuesto:    { nombre: 'Impuesto',           icono: '🏛️', accion: 'pago',       aviso: 7 },
  suscripcion: { nombre: 'Suscripción',        icono: '🔁', accion: 'pago',       aviso: 7 },
  seguro:      { nombre: 'Seguro',             icono: '🛡️', accion: 'pago',       aviso: 15 },
  documento:   { nombre: 'Documento',          icono: '🪪', accion: 'renovacion', aviso: 60 },
  licencia:    { nombre: 'Licencia',           icono: '🚗', accion: 'renovacion', aviso: 60 },
  otro:        { nombre: 'Otro',               icono: '📌', accion: 'tarea',      aviso: 7 },
};
const TIPO_DEFECTO = 'factura';

const ACCIONES = {
  pago:       { boton: '✓ Pagar',   hecho: 'Pagado',   titulo: 'Marcar como pagado', fecha: 'Fecha de pago' },
  renovacion: { boton: '✓ Renovar', hecho: 'Renovado', titulo: 'Cargar la nueva fecha de vencimiento', fecha: 'Fecha de renovación' },
  tarea:      { boton: '✓ Hecho',   hecho: 'Hecho',    titulo: 'Marcar como hecho', fecha: 'Fecha en que se hizo' },
};

const REPETICIONES = {
  mensual:    { meses: 1,   nombre: 'mensual' },
  bimestral:  { meses: 2,   nombre: 'bimestral' },
  trimestral: { meses: 3,   nombre: 'trimestral' },
  semestral:  { meses: 6,   nombre: 'semestral' },
  anual:      { meses: 12,  nombre: 'anual' },
  cada2:      { meses: 24,  nombre: 'cada 2 años' },
  cada3:      { meses: 36,  nombre: 'cada 3 años' },
  cada5:      { meses: 60,  nombre: 'cada 5 años' },
  cada10:     { meses: 120, nombre: 'cada 10 años' },
};

const ETIQUETA_ESTADO = { vencido: 'Vencido', hoy: 'Vence hoy', proximo: 'Por vencer', pendiente: 'Pendiente' };

const $ = (sel) => document.querySelector(sel);
const MONEDAS = { ARS: 'pesos', USD: 'dólares' };
const CAMPO_MONTO = { ARS: 'monto', USD: 'montoUsd' }; // un vencimiento puede tener los dos
const crearFormato = (currency, opciones) => new Intl.NumberFormat('es-AR', { style: 'currency', currency, ...opciones });
const FORMATOS = {
  ARS: { exacto: crearFormato('ARS'), entero: crearFormato('ARS', { maximumFractionDigits: 0 }) },
  USD: { exacto: crearFormato('USD'), entero: crearFormato('USD', { maximumFractionDigits: 0 }) },
};
const formatoFecha = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });

let items = cargar();
let vista = ['calendario', 'gastos'].find((v) => v === localStorage.getItem(CLAVE_VISTA)) || 'lista';
let diaElegido = hoyISO(); // día marcado en el calendario; su mes es el que se muestra
let anioGastos = new Date().getFullYear();
let monedaGastos = 'ARS';
let mesGastos = null; // de 0 a 11, o null para todo el año
let alGuardar = null; // lo usa sync.js para enterarse de los cambios
let alRenderizar = null; // lo usa gcalendar.js para saber si hay algo que actualizar
let pagandoId = null; // id del vencimiento que se está pagando
let restaurar = null; // función que deshace la última acción
let renovandoId = null; // id del vencimiento que se está renovando desde el formulario

// ---------- Datos ----------

function tipoDe(item) {
  return TIPOS[item.tipo] || TIPOS[TIPO_DEFECTO];
}

function accionDe(item) {
  return ACCIONES[tipoDe(item).accion];
}

function avisoDe(item) {
  return Number.isInteger(item.aviso) && item.aviso >= 0 ? item.aviso : tipoDe(item).aviso;
}

// Deja un registro con todos sus campos válidos (sirve para datos viejos e importados).
function normalizar(d) {
  if (!d || typeof d.descripcion !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.fecha)) return null;
  const tipo = TIPOS[d.tipo] ? d.tipo : TIPO_DEFECTO;
  const aviso = Number(d.aviso);
  const numero = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  // Hasta la versión 13 había un solo monto, con su moneda.
  const soloDolares = d.moneda === 'USD' && d.montoUsd === undefined;
  const [cuota, cuotas] = [Number(d.cuota), Number(d.cuotas)];
  const conCuotas = !!REPETICIONES[d.repeticion] && Number.isInteger(cuota) && Number.isInteger(cuotas) && cuota >= 1 && cuota <= cuotas;
  return {
    id: typeof d.id === 'string' ? d.id : nuevoId(),
    tipo,
    descripcion: d.descripcion,
    fecha: d.fecha,
    monto: soloDolares ? null : numero(d.monto),
    montoUsd: numero(soloDolares ? d.monto : d.montoUsd),
    categoria: typeof d.categoria === 'string' ? d.categoria : '',
    repeticion: REPETICIONES[d.repeticion] ? d.repeticion : '',
    cuota: conCuotas ? cuota : null, // cuota 3 de 12: al pagar la última no se crea otra
    cuotas: conCuotas ? cuotas : null,
    aviso: Number.isInteger(aviso) && aviso >= 0 ? aviso : TIPOS[tipo].aviso,
    notas: typeof d.notas === 'string' ? d.notas : '',
    empresa: typeof d.empresa === 'string' ? d.empresa : '', // nombre leído en la factura, para reconocer las próximas
    pagado: !!d.pagado,
    // Vacía en los que se pagaron antes de que la app guardara este dato.
    fechaPago: d.pagado && /^\d{4}-\d{2}-\d{2}$/.test(d.fechaPago) ? d.fechaPago : '',
    siguienteCreado: !!d.siguienteCreado,
    serie: typeof d.serie === 'string' ? d.serie : '', // id del primero de la serie, para el calendario externo
    modificado: Number(d.modificado) > 0 ? Number(d.modificado) : 0,
  };
}

function cargar() {
  try {
    const datos = JSON.parse(localStorage.getItem(CLAVE));
    return Array.isArray(datos) ? datos.map(normalizar).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function guardar() {
  // Se anota cuándo cambió cada uno para saber cuál es el más nuevo al sincronizar.
  const anteriores = new Map(cargar().map((x) => [x.id, x]));
  for (const it of items) if (!mismoContenido(it, anteriores.get(it.id))) it.modificado = Date.now();
  localStorage.setItem(CLAVE, JSON.stringify(items));
  guardarInfoCopia({ cambios: true });
  ocultarDeshacer();
  alGuardar?.();
}

function mismoContenido(a, b) {
  const texto = (x) => (x ? JSON.stringify({ ...normalizar(x), modificado: 0 }) : '');
  return texto(a) === texto(b);
}

// Combina dos listas que partieron de la misma base. Lo que cambió en un solo lado se toma de ese lado.
// Si cambió en los dos, queda el más nuevo, y entre editar y borrar gana editar.
function fusionar(base, local, remoto) {
  const [b, l, r] = [base, local, remoto].map((lista) => new Map(lista.map((x) => [x.id, x])));
  const elegir = (id) => {
    if (mismoContenido(l.get(id), b.get(id))) return r.get(id);
    if (mismoContenido(r.get(id), b.get(id))) return l.get(id);
    if (!l.has(id) || !r.has(id)) return l.get(id) || r.get(id);
    return l.get(id).modificado > r.get(id).modificado ? l.get(id) : r.get(id);
  };
  return [...new Set([...l.keys(), ...r.keys()])].map(elegir).filter(Boolean);
}

function dinero(monto, moneda, formato = 'exacto') {
  return FORMATOS[moneda][formato].format(monto);
}

// Los que tienen monto en esa moneda, con ese monto en "monto".
function gastosEn(moneda, lista) {
  return lista.filter((it) => it[CAMPO_MONTO[moneda]] > 0).map((it) => ({ ...it, monto: it[CAMPO_MONTO[moneda]] }));
}

function leerMonto(sel) {
  const valor = $(sel).value;
  return valor === '' ? null : Number(valor);
}

function nuevoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ---------- Fechas ----------

function hoyISO() {
  return aISO(new Date());
}

function aISO(d) {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${dia}`;
}

function deISO(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(a, m - 1, d);
}

function diasHasta(iso) {
  return Math.round((deISO(iso) - deISO(hoyISO())) / 86400000);
}

function sumarMeses(iso, meses) {
  const d = deISO(iso);
  const diaOriginal = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + meses);
  const ultimoDia = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(diaOriginal, ultimoDia));
  return aISO(d);
}

function estadoDe(item) {
  if (item.pagado) return 'pagado';
  const dias = diasHasta(item.fecha);
  if (dias < 0) return 'vencido';
  if (dias === 0) return 'hoy';
  if (dias <= avisoDe(item)) return 'proximo';
  return 'pendiente';
}

function etiquetaEstado(item, estado) {
  return estado === 'pagado' ? accionDe(item).hecho : ETIQUETA_ESTADO[estado];
}

function textoDias(item) {
  if (item.pagado) return '';
  const dias = diasHasta(item.fecha);
  if (dias < 0) return `hace ${-dias} día${dias === -1 ? '' : 's'}`;
  if (dias === 0) return '';
  return `en ${dias} día${dias === 1 ? '' : 's'}`;
}

// ---------- Render ----------

function render() {
  renderRecordatorioCopia();
  renderAvisoPresupuesto();
  renderResumen();
  renderCategorias();
  renderVista();
  alRenderizar?.();
}

function renderResumen() {
  const grupos = { vencido: [], proximo: [], pendiente: [], pagado: [] };
  for (const it of items) {
    const e = estadoDe(it);
    grupos[e === 'hoy' ? 'proximo' : e].push(it);
  }
  // Las monedas no se mezclan: se muestra un total de cada una.
  const total = (lista) => Object.keys(MONEDAS)
    .map((m) => [m, lista.reduce((s, it) => s + (it[CAMPO_MONTO[m]] || 0), 0)])
    .filter(([, t]) => t)
    .map(([m, t]) => dinero(t, m))
    .join(' + ');
  const pintar = (id, lista) => {
    $(`#res-${id}`).textContent = lista.length;
    $(`#res-${id}-monto`).textContent = total(lista);
  };
  pintar('vencidos', grupos.vencido);
  pintar('proximos', grupos.proximo);
  pintar('pendientes', grupos.pendiente);
  pintar('pagados', grupos.pagado);
}

function categorias() {
  return [...new Set(items.map((it) => it.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
}

function renderCategorias() {
  const cats = categorias();
  const select = $('#filtro-categoria');
  const actual = select.value;
  select.replaceChildren(new Option('Todos los grupos', ''), ...cats.map((c) => new Option(c, c)));
  select.value = cats.includes(actual) ? actual : '';
  $('#lista-categorias').replaceChildren(...cats.map((c) => new Option(c)));
}

function filtrados() {
  const texto = $('#filtro-texto').value.trim().toLowerCase();
  // En los gastos cuentan los pagados y los que faltan pagar.
  const estado = vista === 'gastos' ? 'todos' : $('#filtro-estado').value;
  const tipo = $('#filtro-tipo').value;
  const categoria = $('#filtro-categoria').value;

  return items
    .filter((it) => {
      const e = estadoDe(it);
      if (estado === 'activos' && e === 'pagado') return false;
      if (estado === 'proximo' && e !== 'proximo' && e !== 'hoy') return false;
      if (!['todos', 'activos', 'proximo'].includes(estado) && e !== estado) return false;
      if (tipo && it.tipo !== tipo) return false;
      if (categoria && it.categoria !== categoria) return false;
      if (texto) {
        const enTexto = `${it.descripcion} ${tipoDe(it).nombre} ${it.categoria || ''} ${it.notas || ''}`.toLowerCase();
        if (!enTexto.includes(texto)) return false;
      }
      return true;
    })
    .sort((a, b) => (a.pagado - b.pagado) || a.fecha.localeCompare(b.fecha));
}

function celda(contenido, clase) {
  const td = document.createElement('td');
  if (clase) td.className = clase;
  if (contenido instanceof Node) td.append(contenido);
  else td.textContent = contenido ?? '';
  return td;
}

function boton(texto, accion, id, titulo) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn btn-sm btn-ghost';
  b.textContent = texto;
  b.dataset.accion = accion;
  b.dataset.id = id;
  if (titulo) b.title = titulo;
  return b;
}

// Dibuja la vista elegida. El calendario usa la misma tabla para mostrar el día marcado.
function renderVista() {
  const enCalendario = vista === 'calendario';
  for (const b of document.querySelectorAll('[data-vista]')) b.setAttribute('aria-pressed', b.dataset.vista === vista);
  $('#calendario').hidden = !enCalendario;
  const enGastos = vista === 'gastos';
  $('#gastos').hidden = !enGastos;
  $('#resumen').hidden = enGastos;
  $('#listado').hidden = enGastos;
  $('#filtro-estado').hidden = enGastos;
  if (enGastos) {
    renderGastos(filtrados());
    return;
  }
  let lista = filtrados();
  if (enCalendario) {
    renderCalendario(lista);
    lista = lista.filter((it) => it.fecha === diaElegido);
  }
  renderLista(lista);
  $('#tabla').hidden = enCalendario && lista.length === 0;
  $('#vacio').textContent = enCalendario ? 'No hay vencimientos este día.' : 'No hay vencimientos para mostrar.';
}

function renderLista(lista) {
  const tbody = $('#lista');
  tbody.replaceChildren();
  $('#vacio').hidden = lista.length > 0;

  for (const it of lista) {
    const e = estadoDe(it);
    const tipo = tipoDe(it);
    const accion = accionDe(it);
    const tr = document.createElement('tr');
    if (it.pagado) tr.className = 'fila-pagado';

    const fecha = document.createElement('div');
    fecha.textContent = formatoFecha.format(deISO(it.fecha));
    const dias = textoDias(it);
    if (dias) {
      const s = document.createElement('small');
      s.className = 'repite';
      s.textContent = dias;
      fecha.append(document.createElement('br'), s);
    }

    const desc = document.createElement('div');
    desc.textContent = it.descripcion;
    if (it.repeticion) {
      const r = document.createElement('span');
      r.className = 'repite';
      r.textContent = ` ↻ ${REPETICIONES[it.repeticion].nombre}${it.cuotas ? ` · cuota ${it.cuota} de ${it.cuotas}` : ''}`;
      desc.append(r);
    }
    if (it.notas) {
      const n = document.createElement('span');
      n.className = 'notas';
      n.textContent = it.notas;
      desc.append(n);
    }

    const tipoCelda = document.createElement('div');
    tipoCelda.className = 'tipo';
    tipoCelda.textContent = `${tipo.icono} ${tipo.nombre}`;
    if (it.categoria) {
      const g = document.createElement('span');
      g.className = 'notas';
      g.textContent = it.categoria;
      tipoCelda.append(g);
    }

    const badge = document.createElement('span');
    badge.className = `estado estado-${e === 'hoy' ? 'vencido' : e}`;
    badge.textContent = etiquetaEstado(it, e);

    const estado = document.createElement('div');
    estado.append(badge);
    if (it.pagado && it.fechaPago) {
      const s = document.createElement('small');
      s.className = 'repite fecha-pago';
      s.textContent = `el ${formatoFecha.format(deISO(it.fechaPago))}`;
      estado.append(s);
    }

    const acciones = document.createElement('div');
    acciones.append(
      it.pagado
        ? boton('Desmarcar', 'despagar', it.id, `Volver a dejarlo sin ${accion.hecho.toLowerCase()}`)
        : boton(accion.boton, 'resolver', it.id, accion.titulo),
      boton('Editar', 'editar', it.id),
      boton('Borrar', 'borrar', it.id),
    );

    const montos = document.createElement('div');
    for (const m of Object.keys(MONEDAS)) if (it[CAMPO_MONTO[m]]) {
      montos.append(crear('div', '', dinero(it[CAMPO_MONTO[m]], m)));
      const cambio = cambioDe(it, m);
      if (cambio?.porcentaje > 0) {
        const aviso = crear('small', 'cambio-sube', `▲ ${textoCambio(cambio)}`);
        aviso.title = `La vez anterior fue ${dinero(cambio.antes, m)}`;
        montos.append(aviso);
      }
    }

    tr.append(
      celda(fecha),
      celda(desc),
      celda(tipoCelda),
      celda(montos.childElementCount ? montos : '—', 'num'),
      celda(estado),
      celda(acciones, 'acciones'),
    );
    tbody.append(tr);
  }
}

// ---------- Calendario ----------

const formatoMes = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric' });
const formatoDia = new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
const MAX_POR_DIA = 3;

function conMayuscula(texto) {
  return texto[0].toUpperCase() + texto.slice(1);
}

// Próximas repeticiones que todavía no existen: se crean recién al resolver la actual.
function previstosDelMes(lista, mes) {
  const previstos = [];
  for (const item of lista) {
    const rep = repeticionSiguiente(item);
    if (!rep || item.pagado || item.siguienteCreado) continue;
    let quedan = item.cuotas ? item.cuotas - item.cuota : Infinity;
    let fecha = sumarMeses(item.fecha, rep.meses);
    while (fecha.slice(0, 7) < mes && --quedan) fecha = sumarMeses(fecha, rep.meses);
    if (fecha.slice(0, 7) === mes) previstos.push({ item, fecha });
  }
  return previstos;
}

function agruparPorFecha(lista) {
  const grupos = new Map();
  for (const x of lista) grupos.set(x.fecha, [...(grupos.get(x.fecha) || []), x]);
  return grupos;
}

function renderCalendario(lista) {
  const mes = diaElegido.slice(0, 7);
  const primero = deISO(`${mes}-01`);
  const cantidadDias = new Date(primero.getFullYear(), primero.getMonth() + 1, 0).getDate();
  const porDia = agruparPorFecha(lista);
  const previstos = agruparPorFecha(previstosDelMes(lista, mes));
  const hoy = hoyISO();

  $('#cal-titulo').textContent = conMayuscula(formatoMes.format(primero));

  const celdas = [];
  for (let n = 1; n <= cantidadDias; n++) {
    const fecha = `${mes}-${String(n).padStart(2, '0')}`;
    const delDia = porDia.get(fecha) || [];
    const previstosDia = previstos.get(fecha) || [];
    const eventos = [
      ...delDia.map((it) => {
        const e = estadoDe(it);
        return { texto: `${tipoDe(it).icono} ${it.descripcion}`, clase: `estado-${e === 'hoy' ? 'vencido' : e}` };
      }),
      ...previstosDia.map(({ item }) => ({ texto: `${tipoDe(item).icono} ${item.descripcion}`, clase: 'evento-previsto' })),
    ];

    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cal-dia';
    b.dataset.fecha = fecha;
    b.setAttribute('aria-pressed', fecha === diaElegido);
    if (fecha === hoy) {
      b.classList.add('es-hoy');
      b.setAttribute('aria-current', 'date');
    }
    b.setAttribute('aria-label', formatoDia.format(deISO(fecha)) +
      (delDia.length ? `, ${plural(delDia.length, 'vencimiento', 'vencimientos')}` : '') +
      (previstosDia.length ? `, ${plural(previstosDia.length, 'previsto', 'previstos')}` : ''));
    // La semana empieza el lunes.
    if (n === 1) b.style.gridColumnStart = ((primero.getDay() + 6) % 7) + 1;

    const numero = document.createElement('span');
    numero.className = 'cal-numero';
    numero.textContent = n;
    b.append(numero);
    for (const ev of eventos.slice(0, MAX_POR_DIA)) {
      const s = document.createElement('span');
      s.className = `evento ${ev.clase}`;
      s.textContent = ev.texto;
      b.append(s);
    }
    if (eventos.length > MAX_POR_DIA) {
      const s = document.createElement('span');
      s.className = 'cal-mas';
      s.textContent = `+${eventos.length - MAX_POR_DIA}`;
      b.append(s);
    }
    celdas.push(b);
  }
  $('#cal-dias').replaceChildren(...celdas);

  $('#cal-dia-titulo').textContent = conMayuscula(formatoDia.format(deISO(diaElegido)));
  const previstosElegido = previstos.get(diaElegido) || [];
  $('#cal-previstos').hidden = previstosElegido.length === 0;
  $('#cal-previstos').textContent =
    `Previsto por repetición: ${previstosElegido.map(({ item }) => item.descripcion).join(', ')}. Se crea al resolver el anterior.`;
}

function cambiarVista(nueva) {
  vista = nueva;
  localStorage.setItem(CLAVE_VISTA, vista);
  renderVista();
}

function moverMes(meses) {
  const mes = sumarMeses(`${diaElegido.slice(0, 7)}-01`, meses);
  const hoy = hoyISO();
  diaElegido = mes.slice(0, 7) === hoy.slice(0, 7) ? hoy : mes;
  renderVista();
}

function elegirDia(fecha) {
  diaElegido = fecha;
  renderVista();
  $(`.cal-dia[data-fecha="${fecha}"]`).focus({ preventScroll: true }); // la grilla se volvió a dibujar
}

// ---------- Gastos ----------

const formatoEje = new Intl.NumberFormat('es-AR', { notation: 'compact', maximumFractionDigits: 1 });
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function crear(etiqueta, clase, texto) {
  const e = document.createElement(etiqueta);
  if (clase) e.className = clase;
  if (texto != null) e.textContent = texto;
  return e;
}

// Un gasto cuenta cuando se pagó. Si falta pagar o no se sabe cuándo se pagó, cuenta cuando vence.
function fechaGasto(item) {
  return item.fechaPago || item.fecha;
}

function mesDe(item) {
  return Number(fechaGasto(item).slice(5, 7)) - 1;
}

function sumarGastos(lista) {
  const suma = { pagado: 0, impago: 0, total: 0 };
  for (const it of lista) {
    suma[it.pagado ? 'pagado' : 'impago'] += it.monto;
    suma.total += it.monto;
  }
  return suma;
}

// Paso "redondo" (1, 2 o 5 por una potencia de 10) para que el eje tenga hasta 5 divisiones.
function pasoEje(maximo) {
  const base = 10 ** Math.floor(Math.log10(maximo / 5));
  return [1, 2, 5, 10].map((n) => n * base).find((p) => maximo / p <= 5);
}

function segmentos(suma, maximo, propiedad) {
  return ['pagado', 'impago'].filter((s) => suma[s] > 0).map((s) => {
    const seg = crear('span', `segmento serie-${s}`);
    seg.style[propiedad] = `${(suma[s] / maximo) * 100}%`;
    return seg;
  });
}

function detalleGasto(suma) {
  return `${dinero(suma.total, monedaGastos)}. Pagado ${dinero(suma.pagado, monedaGastos)}, sin pagar ${dinero(suma.impago, monedaGastos)}`;
}

// Muestra el detalle de una barra al pasar el mouse o al enfocarla con el teclado.
function conGlobo(elemento, titulo, suma) {
  const mostrar = () => {
    const globo = $('#gastos-globo');
    const fila = (serie, nombre) => {
      const p = crear('div', 'globo-fila');
      p.append(crear('i', `serie-${serie}`), crear('strong', '', dinero(suma[serie], monedaGastos)), crear('span', '', nombre));
      return p;
    };
    globo.replaceChildren(crear('div', 'globo-titulo', titulo), crear('strong', 'globo-total', dinero(suma.total, monedaGastos)),
      fila('pagado', 'Pagado'), fila('impago', 'Sin pagar'));
    globo.hidden = false;
    const r = elemento.getBoundingClientRect();
    const g = globo.getBoundingClientRect();
    const izquierda = Math.min(Math.max(8, r.left + r.width / 2 - g.width / 2), document.documentElement.clientWidth - g.width - 8);
    globo.style.left = `${izquierda}px`;
    globo.style.top = `${r.top - g.height - 6 < 8 ? r.bottom + 6 : r.top - g.height - 6}px`;
  };
  elemento.addEventListener('mouseenter', mostrar);
  elemento.addEventListener('focus', mostrar);
  elemento.addEventListener('mouseleave', ocultarGlobo);
  elemento.addEventListener('blur', ocultarGlobo);
}

function ocultarGlobo() {
  $('#gastos-globo').hidden = true;
}

function renderGastos(lista) {
  ocultarGlobo();
  const delAnio = lista.filter((it) => Number(fechaGasto(it).slice(0, 4)) === anioGastos);
  const hayDolares = items.some((it) => it.montoUsd > 0);
  if (!hayDolares) monedaGastos = 'ARS';
  $('#gastos-monedas').hidden = !hayDolares;
  for (const b of document.querySelectorAll('[data-moneda]')) b.setAttribute('aria-pressed', b.dataset.moneda === monedaGastos);
  const conMonto = gastosEn(monedaGastos, delAnio);
  const delPeriodo = (l) => (mesGastos === null ? l : l.filter((it) => mesDe(it) === mesGastos));
  const elegidos = delPeriodo(conMonto);
  const periodo = mesGastos === null ? `${anioGastos}` : `${MESES[mesGastos].toLowerCase()} de ${anioGastos}`;

  $('#gastos-titulo').textContent = `Gastos de ${periodo}`;
  $('#btn-anio-completo').hidden = mesGastos === null;
  const suma = sumarGastos(elegidos);
  for (const k of ['total', 'pagado', 'impago']) $(`#gastos-${k}`).textContent = dinero(suma[k], monedaGastos);

  const hayGastos = conMonto.length > 0;
  $('#gastos-graficos').hidden = !hayGastos;
  $('#gastos-vacio').hidden = hayGastos;
  $('#gastos-vacio').textContent = `No hay gastos en ${MONEDAS[monedaGastos]} en ${anioGastos}.`;
  if (hayGastos) {
    renderGastosPorMes(conMonto);
    renderGastosPorTipo(elegidos, suma.total, periodo);
    renderTablaGastos(conMonto);
  }

  renderPresupuesto();
  renderTuMes();

  const sinMonto = delPeriodo(delAnio).filter((it) => !(it.monto > 0) && !(it.montoUsd > 0)).length;
  const sinFecha = elegidos.filter((it) => it.pagado && !it.fechaPago).length;
  $('#gastos-nota').textContent = 'Lo pagado cuenta en el mes en que lo pagaste; lo que falta pagar, en el mes en que vence. No se incluyen las repeticiones futuras que todavía no se crearon.' +
    (sinMonto ? ` ${sinMonto === 1 ? 'Hay 1 vencimiento sin monto que no se suma.' : `Hay ${sinMonto} vencimientos sin monto que no se suman.`}` : '') +
    (sinFecha ? ` ${sinFecha === 1 ? 'Hay 1 gasto pagado sin fecha de pago: cuenta' : `Hay ${sinFecha} gastos pagados sin fecha de pago: cuentan`} por su vencimiento. Podés cargarla con Editar.` : '');
}

function renderGastosPorMes(lista) {
  const sumas = MESES.map((_, m) => sumarGastos(lista.filter((it) => mesDe(it) === m)));
  const presupuesto = hayFiltros() ? 0 : presupuestoDe(monedaGastos);
  const mayor = Math.max(presupuesto, ...sumas.map((s) => s.total));
  const paso = pasoEje(mayor);
  const divisiones = Math.ceil(mayor / paso);
  const tope = paso * divisiones;

  $('#gastos-mes-titulo').textContent = `Por mes en ${anioGastos}`;
  $('#gastos-eje').replaceChildren(...Array.from({ length: divisiones + 1 }, (_, i) => {
    const linea = crear('div', 'grafico-linea');
    linea.style.bottom = `${(i / divisiones) * 100}%`;
    linea.append(crear('span', '', formatoEje.format(i * paso)));
    return linea;
  }));
  $('#leyenda-presupuesto').hidden = !presupuesto;
  if (presupuesto) {
    const linea = crear('div', 'linea-presupuesto');
    linea.style.bottom = `${(presupuesto / tope) * 100}%`;
    $('#leyenda-presupuesto b').textContent = `Presupuesto por mes: ${dinero(presupuesto, monedaGastos, 'entero')}`;
    $('#gastos-eje').append(linea);
  }
  $('#gastos-meses').replaceChildren(...sumas.map((s, m) => {
    const b = crear('button', 'grafico-mes');
    b.type = 'button';
    b.dataset.mes = m;
    b.setAttribute('aria-pressed', m === mesGastos);
    b.setAttribute('aria-label', `${MESES[m]}: ${detalleGasto(s)}`);
    const columna = crear('span', 'columna');
    columna.append(...segmentos(s, tope, 'height'));
    b.append(columna, crear('span', 'grafico-nombre', MESES[m].slice(0, 3)));
    conGlobo(b, `${MESES[m]} de ${anioGastos}`, s);
    return b;
  }));
}

function renderGastosPorTipo(lista, total, periodo) {
  $('#gastos-tipo-titulo').textContent = `Por tipo en ${periodo}`;
  const filas = Object.entries(TIPOS)
    .map(([clave, tipo]) => ({ tipo, suma: sumarGastos(lista.filter((it) => it.tipo === clave)) }))
    .filter((f) => f.suma.total > 0)
    .sort((x, y) => y.suma.total - x.suma.total);
  if (!filas.length) {
    $('#gastos-tipos').replaceChildren(crear('p', 'ayuda', 'No hay gastos con monto en este mes.'));
    return;
  }
  const mayor = filas[0].suma.total;
  $('#gastos-tipos').replaceChildren(...filas.map(({ tipo, suma }) => {
    const fila = crear('div', 'gasto-tipo');
    fila.tabIndex = 0;
    fila.setAttribute('role', 'img');
    const porcentaje = `${Math.round((suma.total / total) * 100)}%`;
    fila.setAttribute('aria-label', `${tipo.nombre}: ${detalleGasto(suma)}. ${porcentaje} del total`);
    const barra = crear('span', 'barra');
    barra.append(...segmentos(suma, mayor, 'width'));
    fila.append(crear('span', 'gasto-tipo-nombre', `${tipo.icono} ${tipo.nombre}`), barra,
      crear('span', 'gasto-tipo-monto', dinero(suma.total, monedaGastos, 'entero')));
    conGlobo(fila, `${tipo.nombre} (${porcentaje} del total)`, suma);
    return fila;
  }));
}

function renderTablaGastos(lista) {
  $('#gastos-tabla-titulo').textContent = `Detalle por mes y tipo en ${anioGastos}`;
  const tipos = Object.keys(TIPOS).filter((t) => lista.some((it) => it.tipo === t));
  const meses = MESES.map((_, m) => m).filter((m) => lista.some((it) => mesDe(it) === m));
  const fila = (nombre, gastos) => {
    const tr = document.createElement('tr');
    const th = crear('th', '', nombre);
    th.scope = 'row';
    const montos = [...tipos.map((t) => gastos.filter((it) => it.tipo === t)), gastos].map((l) => sumarGastos(l).total);
    tr.append(th, ...montos.map((n) => crear('td', '', n ? dinero(n, monedaGastos, 'entero') : '—')));
    return tr;
  };
  const encabezado = document.createElement('tr');
  encabezado.append(...['Mes', ...tipos.map((t) => TIPOS[t].nombre), 'Total'].map((t) => {
    const th = crear('th', '', t);
    th.scope = 'col';
    return th;
  }));
  const thead = document.createElement('thead');
  const tbody = document.createElement('tbody');
  const tfoot = document.createElement('tfoot');
  thead.append(encabezado);
  tbody.append(...meses.map((m) => fila(MESES[m], lista.filter((it) => mesDe(it) === m))));
  tfoot.append(fila('Total', lista));
  $('#gastos-tabla').replaceChildren(thead, tbody, tfoot);
}

function hayFiltros() {
  return ['#filtro-texto', '#filtro-tipo', '#filtro-categoria'].some((s) => $(s).value.trim() !== '');
}

function presupuestoDe(moneda) {
  const monto = Number(leerObjeto(CLAVE_PRESUPUESTO)?.[moneda]);
  return monto > 0 ? monto : 0;
}

function guardarPresupuesto(cambios) {
  localStorage.setItem(CLAVE_PRESUPUESTO, JSON.stringify({ ...leerObjeto(CLAVE_PRESUPUESTO), ...cambios }));
}

function cambiarPresupuesto(moneda, monto) {
  cambiarAjustes({ [moneda]: monto });
}

function cambiarAjustes(cambios) {
  // La hora del cambio permite saber cuál es el más nuevo al sincronizar.
  guardarPresupuesto({ ...cambios, oculto: '', modificado: Date.now() });
  render();
  alGuardar?.();
}

// Total de un mes ("2026-12") entre lo pagado y lo que falta pagar, sin filtros.
function totalDelMes(mes, moneda) {
  return sumarGastos(gastosEn(moneda, items.filter((it) => fechaGasto(it).startsWith(mes)))).total;
}

// ---------- Tu mes: ingreso, dólares en pesos y comparación con el mes anterior ----------

// Los ingresos y las cotizaciones se guardan por mes ({ "2026-12": 900000 }) y valen hasta que se carga otro:
// así un aumento de sueldo no cambia los meses pasados.
function valoresPorMes(clave) {
  return Object.fromEntries(Object.entries(leerObjeto(CLAVE_PRESUPUESTO)?.[clave] || {})
    .filter(([mes, n]) => /^\d{4}-\d{2}$/.test(mes) && Number(n) >= 0).map(([mes, n]) => [mes, Number(n)]).sort());
}

function valorDelMes(clave, mes) {
  return Object.entries(valoresPorMes(clave)).filter(([m]) => m <= mes).pop()?.[1] || 0;
}

const ingresoDe = (mes) => valorDelMes('ingresos', mes);
// Antes de la primera cotización cargada se usa esa: es solo una aproximación.
const cotizacionDe = (mes) => valorDelMes('cotizaciones', mes) || Object.values(valoresPorMes('cotizaciones')).find((n) => n > 0) || 0;

// Todo lo de un mes, sin filtros y con los dólares pasados a pesos si hay cotización.
function resumenDelMes(mes, cotizacion = cotizacionDe(mes)) {
  const lista = items.filter((it) => fechaGasto(it).startsWith(mes));
  const [pesos, dolares] = ['ARS', 'USD'].map((m) => sumarGastos(gastosEn(m, lista)));
  const enPesos = (k) => pesos[k] + dolares[k] * cotizacion;
  return { pagado: enPesos('pagado'), impago: enPesos('impago'), total: enPesos('total'), dolares: dolares.total, cotizacion };
}

const mesAnterior = (mes) => sumarMeses(`${mes}-01`, -1).slice(0, 7);
const mismoGasto = (a, b) => (a.serie || a.id) === (b.serie || b.id)
  || (a.tipo === b.tipo && a.categoria === b.categoria && a.descripcion.trim().toLowerCase() === b.descripcion.trim().toLowerCase());

// Cuánto cambió respecto de la vez anterior, o null si no hay con qué comparar o es casi igual.
function cambioDe(item, moneda, monto = item[CAMPO_MONTO[moneda]]) {
  const campo = CAMPO_MONTO[moneda];
  if (!(monto > 0)) return null;
  const previo = items
    .filter((x) => x.id !== item.id && x[campo] > 0 && x.fecha.slice(0, 7) < item.fecha.slice(0, 7) && mismoGasto(x, item))
    .sort((a, b) => b.fecha.localeCompare(a.fecha))[0];
  const porcentaje = previo ? Math.round((monto / previo[campo] - 1) * 100) : 0;
  return porcentaje ? { porcentaje, antes: previo[campo], fecha: previo.fecha, monto, moneda } : null;
}

const textoCambio = (c) => `${Math.abs(c.porcentaje)}% ${c.porcentaje > 0 ? 'más' : 'menos'}`;

function mesGastosElegido() {
  return mesGastos === null ? hoyISO().slice(0, 7) : `${anioGastos}-${String(mesGastos + 1).padStart(2, '0')}`;
}

function renderTuMes() {
  const mes = mesGastosElegido();
  const nombreMes = (m) => formatoMes.format(deISO(`${m}-01`));
  const r = resumenDelMes(mes);
  const ingreso = ingresoDe(mes);
  const pesos = (n) => dinero(n, 'ARS', 'entero');
  const conDolares = items.some((it) => it.montoUsd > 0);

  $('#mes-titulo').textContent = `Tu mes: ${nombreMes(mes)}`;
  $('#mes-cotizacion').hidden = !conDolares;
  for (const [campo, valor] of [['#campo-ingreso', ingreso], ['#campo-cotizacion', valorDelMes('cotizaciones', mes)]]) {
    if (document.activeElement !== $(campo)) $(campo).value = valor || '';
  }

  const resto = ingreso - r.total;
  $('#mes-queda').hidden = !ingreso;
  $('#mes-queda').classList.toggle('es-negativo', resto < 0);
  $('#mes-queda-texto').textContent = resto >= 0 ? 'Te queda' : 'Te falta';
  $('#mes-queda-monto').textContent = pesos(Math.abs(resto));
  $('#mes-queda-detalle').textContent = `Los gastos son el ${Math.round((r.total / ingreso) * 100)}% de tu ingreso de ${pesos(ingreso)}, contando lo que falta pagar.`;
  for (const k of ['pagado', 'impago']) $(`#mes-${k}`).textContent = pesos(r[k]);
  $('#mes-barra').replaceChildren(...segmentos(r, Math.max(ingreso, r.total), 'width'));

  const lineas = [];
  if (!ingreso) lineas.push('Poné tu sueldo o ingreso del mes y vas a ver cuánto te queda.');
  if (r.dolares && r.cotizacion) {
    lineas.push(`Total aproximado: ${pesos(r.total)}. Incluye ${dinero(r.dolares, 'USD')} a ${pesos(r.cotizacion)} por dólar, sin impuestos ni recargos.`);
  } else if (r.dolares) lineas.push(`Hay ${dinero(r.dolares, 'USD')} sin sumar: poné la cotización del dólar para incluirlos.`);
  // Los dos meses con la misma cotización: así se compara lo que se gastó y no cuánto se movió el dólar.
  const previo = resumenDelMes(mesAnterior(mes), r.cotizacion);
  if (previo.total && r.total) {
    const p = Math.round((r.total / previo.total - 1) * 100);
    lineas.push(`${p ? `${Math.abs(p)}% ${p > 0 ? 'más' : 'menos'} que` : 'Casi igual que'} en ${nombreMes(mesAnterior(mes))} (${pesos(previo.total)})${(r.dolares || previo.dolares) && !r.cotizacion ? ', solo en pesos' : ''}.`);
  }
  $('#mes-lineas').replaceChildren(...lineas.map((t) => crear('li', '', t)));

  const cambios = items.filter((it) => fechaGasto(it).startsWith(mes))
    .flatMap((it) => Object.keys(MONEDAS).map((m) => ({ it, c: cambioDe(it, m) }))).filter((x) => x.c)
    .sort((a, b) => b.c.porcentaje - a.c.porcentaje);
  $('#mes-cambios').hidden = !cambios.length;
  $('#mes-cambios-lista').replaceChildren(...cambios.map(({ it, c }) => {
    const li = crear('li');
    li.append(crear('span', '', it.descripcion), crear('strong', c.porcentaje > 0 ? 'cambio-sube' : '', textoCambio(c)),
      crear('small', '', `${dinero(c.antes, c.moneda)} → ${dinero(c.monto, c.moneda)}`));
    return li;
  }));
}

function guardarTuMes() {
  const mes = mesGastosElegido();
  const cambios = {};
  for (const [clave, campo] of [['ingresos', '#campo-ingreso'], ['cotizaciones', '#campo-cotizacion']]) {
    const valor = Number($(campo).value) || 0;
    if (valor !== valorDelMes(clave, mes)) cambios[clave] = { ...valoresPorMes(clave), [mes]: valor };
  }
  document.activeElement?.blur();
  if (Object.keys(cambios).length) cambiarAjustes(cambios);
}

function renderPresupuesto() {
  const presupuesto = presupuestoDe(monedaGastos);
  if (document.activeElement !== $('#campo-presupuesto')) $('#campo-presupuesto').value = presupuesto || '';
  $('#campo-presupuesto').setAttribute('aria-label', `Presupuesto por mes en ${MONEDAS[monedaGastos]}`);
  const hoy = hoyISO();
  const mes = mesGastos === null ? hoy.slice(0, 7) : `${anioGastos}-${String(mesGastos + 1).padStart(2, '0')}`;
  const nombre = formatoMes.format(deISO(`${mes}-01`));
  if (!presupuesto) {
    $('#presupuesto-estado').textContent = `Poné cuánto querés gastar por mes en ${MONEDAS[monedaGastos]} y la app te avisa si te pasás.`;
    return;
  }
  const total = totalDelMes(mes, monedaGastos);
  const resto = presupuesto - total;
  $('#presupuesto-estado').textContent =
    `En ${nombre} vas ${dinero(total, monedaGastos)} de ${dinero(presupuesto, monedaGastos)} (${Math.round((total / presupuesto) * 100)}%). ` +
    (resto >= 0 ? `Te quedan ${dinero(resto, monedaGastos)}.` : `Te pasaste por ${dinero(-resto, monedaGastos)}.`);
}

function renderAvisoPresupuesto() {
  const mes = hoyISO().slice(0, 7);
  const excesos = Object.keys(MONEDAS)
    .map((m) => ({ m, exceso: presupuestoDe(m) ? totalDelMes(mes, m) - presupuestoDe(m) : 0 }))
    .filter((x) => x.exceso > 0);
  const ingreso = ingresoDe(mes);
  const falta = ingreso ? resumenDelMes(mes).total - ingreso : 0;
  $('#aviso-presupuesto').hidden = !(excesos.length || falta > 0) || leerObjeto(CLAVE_PRESUPUESTO)?.oculto === mes;
  const partes = [];
  if (excesos.length) partes.push(`te pasás del presupuesto por ${excesos.map((x) => dinero(x.exceso, x.m)).join(' y ')}`);
  if (falta > 0) partes.push(`los gastos superan tu ingreso por ${dinero(falta, 'ARS', 'entero')}`);
  $('#aviso-presupuesto-texto').textContent = `Este mes ${partes.join(' y ')}, contando lo que falta pagar.`;
}

// Archivo CSV con el formato que abre Excel en español: separado por punto y coma y con coma decimal.
function descargarExcel() {
  const periodo = mesGastos === null ? `${anioGastos}` : `${anioGastos}-${String(mesGastos + 1).padStart(2, '0')}`;
  const celdaCsv = (v) => {
    const texto = String(v ?? '');
    const seguro = /^[=+\-@\t\r]/.test(texto) ? `'${texto}` : texto; // evita que Excel lo tome como fórmula
    return `"${seguro.replaceAll('"', '""')}"`;
  };
  const fecha = (iso) => (iso ? formatoFecha.format(deISO(iso)) : '');
  const delPeriodo = filtrados().filter((it) => fechaGasto(it).startsWith(periodo));
  // Una fila por moneda: el que tiene monto en las dos aparece dos veces.
  const filas = Object.keys(MONEDAS)
    .flatMap((moneda) => gastosEn(moneda, delPeriodo).map((it) => ({ ...it, moneda })))
    .sort((x, y) => fechaGasto(x).localeCompare(fechaGasto(y)))
    .map((it) => [
      ...[fecha(it.fecha), fecha(it.fechaPago), it.descripcion, tipoDe(it).nombre, it.categoria, it.pagado ? 'Pagado' : 'Sin pagar', it.moneda].map(celdaCsv),
      String(it.monto).replace('.', ','),
      celdaCsv(it.notas),
    ].join(';'));
  const titulos = ['Vencimiento', 'Fecha de pago', 'Descripción', 'Tipo', 'Grupo', 'Estado', 'Moneda', 'Monto', 'Notas'].map(celdaCsv).join(';');
  descargarArchivo(`\uFEFF${[titulos, ...filas].join('\r\n')}\r\n`, 'text/csv;charset=utf-8', `gastos-${periodo}.csv`);
}

function elegirAnio(anio) {
  anioGastos = anio;
  mesGastos = null;
  renderVista();
}

let scrollPropio = null; // posición a la que llevó la app, para no tomarla como que la persona se movió

function elegirMes(mes) {
  mesGastos = mes === mesGastos ? null : mes; // tocar el mismo mes vuelve al año completo
  // El panel de arriba cambia de alto: se corre la página para que el gráfico quede donde estaba.
  const antes = $('#gastos-meses').getBoundingClientRect().top;
  renderVista();
  window.scrollBy({ top: $('#gastos-meses').getBoundingClientRect().top - antes, behavior: 'instant' });
  scrollPropio = window.scrollY;
  $(`.grafico-mes[data-mes="${mes}"]`).focus({ preventScroll: true });
}

// ---------- Formulario ----------

function abrirFormulario(item, opciones) {
  llenarFormulario(item, opciones);
  $('#dialogo').showModal();
  $('#campo-descripcion').focus();
}

function llenarFormulario(item, { titulo, renovarDe, fecha } = {}) {
  renovandoId = renovarDe || null;
  $('#dialogo-titulo').textContent = titulo || (item?.id ? 'Editar vencimiento' : 'Nuevo vencimiento');
  $('#campo-id').value = item?.id || '';
  $('#campo-tipo').value = item?.tipo || TIPO_DEFECTO;
  $('#campo-descripcion').value = item?.descripcion || '';
  $('#campo-fecha').value = item?.fecha || fecha || hoyISO();
  $('#campo-monto').value = item?.monto ?? '';
  $('#campo-monto-usd').value = item?.montoUsd ?? '';
  $('#campo-categoria').value = item?.categoria || '';
  $('#campo-repeticion').value = item?.repeticion || '';
  $('#campo-aviso').value = item ? avisoDe(item) : TIPOS[TIPO_DEFECTO].aviso;
  $('#campo-notas').value = item?.notas || '';
  $('#campo-pagado').checked = !!item?.pagado;
  $('#campo-fecha-pago').value = item?.fechaPago || '';
  $('#campo-cuota').value = item?.cuota ?? '';
  $('#campo-cuotas').value = item?.cuotas ?? '';
  $('#campo-empresa').value = item?.empresa || '';
  actualizarFormularioSegunTipo();
  actualizarCuotas();
}

// Ajusta los textos del formulario según el tipo elegido.
function actualizarCuotas() {
  const seRepite = !!$('#campo-repeticion').value;
  $('#fila-cuotas').hidden = !seRepite;
  const [cuota, cuotas] = [Number($('#campo-cuota').value), Number($('#campo-cuotas').value)];
  let error = '';
  if (seRepite && cuota && !cuotas) error = 'Completá el total de cuotas.';
  if (seRepite && cuotas && cuota > cuotas) error = 'El total no puede ser menor que la cuota actual.';
  $('#campo-cuotas').setCustomValidity(error);
}

function actualizarFormularioSegunTipo() {
  const tipo = TIPOS[$('#campo-tipo').value] || TIPOS[TIPO_DEFECTO];
  $('#texto-pagado').textContent = ACCIONES[tipo.accion].hecho;
  $('#texto-fecha-pago').textContent = ACCIONES[tipo.accion].fecha;
  $('#fila-fecha-pago').hidden = !$('#campo-pagado').checked;
  $('#campo-descripcion').placeholder = {
    factura: 'Ej: Luz – Edenor',
    tarjeta: 'Ej: Visa Banco Nación (terminada en 1234)',
    impuesto: 'Ej: Patente del auto',
    suscripcion: 'Ej: Netflix',
    seguro: 'Ej: Seguro del auto',
    documento: 'Ej: DNI, pasaporte',
    licencia: 'Ej: Licencia de conducir',
    otro: 'Ej: Service del auto',
  }[$('#campo-tipo').value] || '';
}

function guardarFormulario() {
  const id = $('#campo-id').value;
  const aviso = parseInt($('#campo-aviso').value, 10);
  const tipo = $('#campo-tipo').value;
  const conCuotas = $('#campo-repeticion').value && Number($('#campo-cuotas').value) > 0;
  const datos = {
    tipo: TIPOS[tipo] ? tipo : TIPO_DEFECTO,
    descripcion: $('#campo-descripcion').value.trim(),
    fecha: $('#campo-fecha').value,
    monto: leerMonto('#campo-monto'),
    montoUsd: leerMonto('#campo-monto-usd'),
    categoria: $('#campo-categoria').value.trim(),
    repeticion: $('#campo-repeticion').value,
    cuota: conCuotas ? Number($('#campo-cuota').value) || 1 : null,
    cuotas: conCuotas ? Number($('#campo-cuotas').value) : null,
    aviso: Number.isInteger(aviso) && aviso >= 0 ? aviso : TIPOS[tipo].aviso,
    notas: $('#campo-notas').value.trim(),
    empresa: $('#campo-empresa').value,
    pagado: $('#campo-pagado').checked,
    fechaPago: $('#campo-pagado').checked ? $('#campo-fecha-pago').value : '',
  };
  if (!datos.descripcion || !datos.fecha) return;

  const editado = id && items.find((x) => x.id === id);
  if (editado) {
    const it = editado;
    const yaEstabaPagado = it.pagado;
    if (yaEstabaPagado && !datos.pagado) quitarSiguiente(it);
    Object.assign(it, datos);
    if (!yaEstabaPagado && datos.pagado) crearSiguiente(it);
  } else {
    // Conserva el id si se borró en otro dispositivo mientras se editaba acá.
    const it = { id: id || nuevoId(), ...datos, siguienteCreado: false, serie: '' };
    items.push(it);
    if (renovandoId) {
      // El vencimiento anterior queda como renovado y ya tiene su reemplazo.
      const anterior = items.find((x) => x.id === renovandoId);
      if (anterior) {
        it.serie = anterior.serie || anterior.id;
        anterior.pagado = true;
        anterior.fechaPago = hoyISO();
        anterior.siguienteCreado = true;
      }
    } else if (datos.pagado) {
      crearSiguiente(it);
    }
  }
  renovandoId = null;
  guardar();
  render();
}

// Al pagar un vencimiento que se repite, se crea el próximo automáticamente.
// Cada cuánto se repite, o nada si ya no hay otro después (la última cuota).
function repeticionSiguiente(item) {
  return item.cuotas && item.cuota >= item.cuotas ? null : REPETICIONES[item.repeticion];
}

function crearSiguiente(item) {
  const rep = repeticionSiguiente(item);
  if (!rep || item.siguienteCreado) return;
  const fecha = sumarMeses(item.fecha, rep.meses);
  const serie = item.serie || item.id;
  // El mismo id en todos los dispositivos evita que aparezca repetido si se paga en dos a la vez.
  const id = `${serie}_${fecha}`;
  items.push({ ...item, id: items.some((x) => x.id === id) ? nuevoId() : id, fecha, pagado: false, fechaPago: '', siguienteCreado: false, serie, cuota: item.cuotas ? item.cuota + 1 : null });
  item.siguienteCreado = true;
}

// Al desmarcar un pago se quita el siguiente que se creó solo, salvo que lo hayas cambiado o pagado.
function quitarSiguiente(item) {
  const rep = REPETICIONES[item.repeticion];
  if (!rep || !item.siguienteCreado) return;
  const fecha = sumarMeses(item.fecha, rep.meses);
  const campos = ['tipo', 'descripcion', 'monto', 'montoUsd', 'categoria', 'repeticion', 'aviso', 'notas'];
  const siguiente = items.find((x) => x !== item && !x.pagado && x.fecha === fecha && campos.every((k) => x[k] === item[k]));
  if (!siguiente) return;
  items = items.filter((x) => x !== siguiente);
  item.siguienteCreado = false;
}

// ---------- Acciones ----------

function accionLista(accion, id) {
  const it = items.find((x) => x.id === id);
  if (!it) return;
  if (accion === 'editar') return abrirFormulario(it);
  if (accion === 'resolver') {
    if (tipoDe(it).accion === 'renovacion') {
      // Un documento renovado tiene una fecha nueva que hay que cargar: se propone una.
      const rep = REPETICIONES[it.repeticion];
      const sugerida = rep ? sumarMeses(it.fecha, rep.meses) : '';
      return abrirFormulario(
        { ...it, id: '', fecha: sugerida, pagado: false, fechaPago: '' },
        { titulo: `Renovar: ${it.descripcion}`, renovarDe: it.id },
      );
    }
    if (tipoDe(it).accion === 'pago') return abrirPago(it);
    conDeshacer(`“${it.descripcion}” quedó como hecho.`, () => marcarResuelto(it, hoyISO()));
  } else if (accion === 'despagar') {
    conDeshacer(`Se desmarcó “${it.descripcion}”.`, () => {
      quitarSiguiente(it);
      it.pagado = false;
      it.fechaPago = '';
    });
  } else if (accion === 'borrar') {
    if (!confirm(`¿Borrar "${it.descripcion}"?`)) return;
    conDeshacer(`Se borró “${it.descripcion}”.`, () => {
      items = items.filter((x) => x.id !== id);
    });
  }
}

function marcarResuelto(item, fecha) {
  item.pagado = true;
  item.fechaPago = fecha;
  crearSiguiente(item);
}

// Pide el monto al pagar porque suele cambiar de un mes a otro.
// Mientras se escribe el monto, dice cuánto cambió respecto de la vez anterior.
function mostrarCambioPago() {
  const item = items.find((x) => x.id === pagandoId);
  const cambios = !item ? [] : [['ARS', '#pago-monto'], ['USD', '#pago-monto-usd']].map(([m, campo]) => cambioDe(item, m, Number($(campo).value))).filter(Boolean);
  $('#pago-cambio').textContent = cambios.map((c) => `${textoCambio(c)} que la vez anterior (${dinero(c.antes, c.moneda)}).`).join(' ');
}

function abrirPago(item) {
  pagandoId = item.id;
  $('#pago-titulo').textContent = `Pagar: ${item.descripcion}`;
  $('#pago-monto').value = item.monto ?? '';
  $('#pago-monto-usd').value = item.montoUsd ?? '';
  $('#pago-fecha').value = hoyISO();
  const rep = repeticionSiguiente(item);
  let siguiente = '';
  if (item.cuotas && !rep) siguiente = `Es la última cuota (${item.cuota} de ${item.cuotas}): no se crea otra.`;
  else if (rep && !item.siguienteCreado) {
    const fecha = formatoFecha.format(deISO(sumarMeses(item.fecha, rep.meses)));
    siguiente = item.cuotas ? `Se crea la cuota ${item.cuota + 1} de ${item.cuotas} para el ${fecha} con los mismos montos.`
      : `Se crea el próximo para el ${fecha} con los mismos montos.`;
  }
  $('#pago-siguiente').textContent = siguiente;
  mostrarCambioPago();
  $('#dialogo-pago').showModal();
  $(item.montoUsd && !item.monto ? '#pago-monto-usd' : '#pago-monto').select();
}

function confirmarPago() {
  const it = items.find((x) => x.id === pagandoId);
  pagandoId = null;
  if (!it) return;
  conDeshacer(`Se pagó “${it.descripcion}”.`, () => {
    it.monto = leerMonto('#pago-monto');
    it.montoUsd = leerMonto('#pago-monto-usd');
    marcarResuelto(it, $('#pago-fecha').value);
  });
}

// Hace un cambio, lo guarda y ofrece deshacerlo durante unos segundos.
function conDeshacer(texto, cambio) {
  const previos = structuredClone(items);
  cambio();
  guardar();
  render();
  const posteriores = structuredClone(items);
  restaurar = () => {
    // Solo se revierte esta acción: lo que haya llegado después de otro dispositivo se conserva.
    items = fusionar(posteriores, items, previos);
    guardar();
    render();
  };
  $('#deshacer-texto').textContent = texto;
  $('#deshacer').hidden = false;
  clearTimeout(conDeshacer.reloj);
  conDeshacer.reloj = setTimeout(ocultarDeshacer, SEGUNDOS_DESHACER * 1000);
}

function ocultarDeshacer() {
  restaurar = null;
  $('#deshacer').hidden = true;
}

function descargarArchivo(contenido, tipo, nombre) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---------- Copia de seguridad ----------

let copiaElegida = null; // vencimientos del archivo elegido, a la espera de confirmación

function plural(n, uno, varios) {
  return `${n} ${n === 1 ? uno : varios}`;
}

function leerObjeto(clave) {
  try {
    const datos = JSON.parse(localStorage.getItem(clave));
    return datos && typeof datos === 'object' ? datos : null;
  } catch {
    return null;
  }
}

function infoCopia() {
  const info = leerObjeto(CLAVE_COPIA) || {};
  const fechaValida = (f) => (/^\d{4}-\d{2}-\d{2}$/.test(f) ? f : '');
  return { fecha: fechaValida(info.fecha), posponer: fechaValida(info.posponer), cambios: info.cambios !== false };
}

function guardarInfoCopia(cambios) {
  localStorage.setItem(CLAVE_COPIA, JSON.stringify({ ...infoCopia(), ...cambios }));
}

function textoUltimaCopia(info) {
  if (!info.fecha) return 'Todavía no descargaste ninguna copia.';
  const dias = -diasHasta(info.fecha);
  const cuando = dias <= 0 ? 'hoy' : dias === 1 ? 'ayer' : `hace ${dias} días`;
  return `Última copia: ${cuando} (${formatoFecha.format(deISO(info.fecha))}).`;
}

function renderRecordatorioCopia() {
  const info = infoCopia();
  const toca = !info.fecha || -diasHasta(info.fecha) >= DIAS_ENTRE_COPIAS;
  const pospuesto = info.posponer && diasHasta(info.posponer) > 0;
  // Con copias automáticas en la cuenta no hace falta recordarlo.
  const auto = leerObjeto(CLAVE_COPIA_AUTO)?.dia;
  const conAuto = !!auto && -diasHasta(auto) < DIAS_ENTRE_COPIAS;
  $('#recordatorio-copia').hidden = !(items.length && info.cambios && toca && !pospuesto && !conAuto);
  $('#recordatorio-texto').textContent =
    `${textoUltimaCopia(info)} Si se borran los datos del navegador, perdés tus vencimientos.`;
}

function descargarCopia() {
  descargarArchivo(JSON.stringify(items, null, 2), 'application/json', `vencimientos-${hoyISO()}.json`);
  guardarInfoCopia({ fecha: hoyISO(), cambios: false, posponer: '' });
  renderRecordatorioCopia();
}

function mensajeCopia(texto, esError = false) {
  const p = $('#copia-mensaje');
  p.textContent = texto;
  p.hidden = !texto;
  p.classList.toggle('es-error', esError);
}

function mostrarInicioCopia() {
  copiaElegida = null;
  $('#copia-inicio').hidden = false;
  $('#copia-confirmar').hidden = true;

  const info = infoCopia();
  let estado = textoUltimaCopia(info);
  if (info.fecha) estado += info.cambios ? ' Hubo cambios desde entonces.' : ' Está al día.';
  $('#copia-estado').textContent = items.length ? estado : 'Todavía no hay vencimientos para copiar.';
  $('#btn-descargar-copia').disabled = items.length === 0;

  const anterior = leerAnterior();
  $('#copia-deshacer').hidden = !anterior;
  if (anterior) {
    $('#copia-deshacer-texto').textContent =
      `Vuelve a la lista que tenías antes de restaurar (${plural(anterior.items.length, 'vencimiento', 'vencimientos')}). ` +
      'Se pierde lo que hayas cargado o cambiado después.';
  }
}

function abrirCopia() {
  mensajeCopia('');
  mostrarInicioCopia();
  $('#dialogo-copia').showModal();
}

// Devuelve los vencimientos válidos del archivo, sin repetidos, o lanza un error.
function leerCopia(texto) {
  const datos = JSON.parse(texto);
  if (!Array.isArray(datos)) throw new Error('formato');
  const porId = new Map();
  for (const it of datos.map(normalizar)) if (it && !porId.has(it.id)) porId.set(it.id, it);
  if (porId.size === 0) throw new Error('vacío');
  return { lista: [...porId.values()], descartados: datos.length - porId.size };
}

async function elegirCopia(archivo) {
  let copia;
  try {
    copia = leerCopia(await archivo.text());
  } catch {
    mostrarInicioCopia();
    mensajeCopia('Ese archivo no es una copia de esta app o no tiene vencimientos. No se cambió nada.', true);
    return;
  }
  mostrarCopia(copia, `“${archivo.name}”`);
}

// Muestra qué tiene la copia y espera la confirmación.
function mostrarCopia({ lista, descartados }, nombre) {
  const nuevos = faltantes(lista).length;
  copiaElegida = lista;
  mensajeCopia('');
  $('#copia-contenido').textContent =
    `${nombre} tiene ${plural(lista.length, 'vencimiento', 'vencimientos')}.` +
    (descartados ? ` Se ${descartados === 1 ? 'omite 1 registro dañado o repetido' : `omiten ${descartados} registros dañados o repetidos`}.` : '');
  $('#copia-agregar-texto').textContent = nuevos
    ? `Suma ${plural(nuevos, 'vencimiento', 'vencimientos')} y deja los actuales como están.`
    : 'Ya tenés todos los de la copia: no se agregaría nada.';
  $('#copia-reemplazar-texto').textContent =
    `Quita los ${items.length} actuales y deja solo los de la copia.`;
  $(`input[name="modo-copia"][value="${items.length ? 'agregar' : 'reemplazar'}"]`).checked = true;
  $('#copia-inicio').hidden = true;
  $('#copia-confirmar').hidden = false;
}

function faltantes(lista) {
  const ids = new Set(items.map((x) => x.id));
  return lista.filter((x) => !ids.has(x.id));
}

function leerAnterior() {
  const datos = leerObjeto(CLAVE_ANTERIOR);
  return datos && Array.isArray(datos.items) ? { items: datos.items.map(normalizar).filter(Boolean) } : null;
}

function restaurarCopia() {
  if (!copiaElegida) return;
  const reemplazar = $('input[name="modo-copia"]:checked').value === 'reemplazar';
  const nuevos = faltantes(copiaElegida);
  if (!reemplazar && nuevos.length === 0) {
    mostrarInicioCopia();
    mensajeCopia('Ya tenías todos los vencimientos de la copia. No se cambió nada.');
    return;
  }
  const previos = items;
  const cantidad = reemplazar ? copiaElegida.length : nuevos.length;
  try {
    localStorage.setItem(CLAVE_ANTERIOR, JSON.stringify({ items: previos }));
    items = reemplazar ? copiaElegida : [...previos, ...nuevos];
    guardar();
  } catch {
    items = previos;
    mostrarInicioCopia();
    mensajeCopia('No hay espacio en el navegador para restaurar la copia. Tus vencimientos siguen como estaban.', true);
    return;
  }
  render();
  mostrarInicioCopia();
  mensajeCopia(reemplazar
    ? `Listo: la lista ahora tiene ${plural(cantidad, 'vencimiento', 'vencimientos')} de la copia.`
    : `Listo: se ${cantidad === 1 ? 'agregó 1 vencimiento' : `agregaron ${cantidad} vencimientos`}.`);
}

function deshacerRestauracion() {
  const anterior = leerAnterior();
  if (!anterior || !confirm('¿Volver a la lista que tenías antes de restaurar? Se pierde lo que hayas cambiado después.')) return;
  items = anterior.items;
  guardar();
  localStorage.removeItem(CLAVE_ANTERIOR);
  render();
  mostrarInicioCopia();
  mensajeCopia('Listo: volviste a la lista anterior.');
}

// ---------- Avisos ----------

const TEXTO_ETAPA = { vencido: 'ya venció', hoy: 'vence hoy', manana: 'vence mañana' };
let diaMostrado = hoyISO();
let revisando = false;

function infoAvisos() {
  const info = leerObjeto(CLAVE_AVISOS) || {};
  const avisados = info.avisados && typeof info.avisados === 'object' ? info.avisados : {};
  return { activo: info.activo === true, avisados };
}

function guardarInfoAvisos(cambios) {
  localStorage.setItem(CLAVE_AVISOS, JSON.stringify({ ...infoAvisos(), ...cambios }));
}

// 'incompatible', 'bloqueado', 'activo' o 'inactivo'
function estadoAvisos() {
  if (!('Notification' in window) || !window.isSecureContext) return 'incompatible';
  if (Notification.permission === 'denied') return 'bloqueado';
  return infoAvisos().activo && Notification.permission === 'granted' ? 'activo' : 'inactivo';
}

// Etapa por la que corresponde avisar, o '' si todavía falta.
function etapaAviso(item) {
  const estado = estadoDe(item);
  if (estado === 'pagado' || estado === 'pendiente') return '';
  return estado === 'proximo' && diasHasta(item.fecha) === 1 ? 'manana' : estado;
}

function textoAviso({ item, etapa }) {
  return `${item.descripcion}: ${TEXTO_ETAPA[etapa] || `vence ${textoDias(item)}`}`;
}

async function mostrarNotificacion(titulo, cuerpo) {
  const opciones = { body: cuerpo, tag: 'vencimientos', renotify: true, lang: 'es' };
  let registro = null;
  try {
    await navigator.serviceWorker.register('sw.js');
    registro = await navigator.serviceWorker.ready;
  } catch {
    // Sin service worker (por ejemplo, abriendo el archivo directamente) se usa el aviso simple.
  }
  if (registro) return registro.showNotification(titulo, opciones);
  const n = new Notification(titulo, opciones);
  n.onclick = () => { window.focus(); n.close(); };
}

// Avisa en una sola notificación lo que cambió de etapa desde el último aviso. Devuelve cuántos avisó.
async function revisarAvisos() {
  if (revisando || estadoAvisos() !== 'activo') return 0;
  revisando = true;
  try {
    const { avisados } = infoAvisos();
    const vigentes = {};
    const nuevos = [];
    // Se leen los datos guardados porque pueden haber cambiado en otra pestaña.
    for (const item of cargar().sort((x, y) => x.fecha.localeCompare(y.fecha))) {
      const etapa = etapaAviso(item);
      if (!etapa) continue;
      vigentes[item.id] = `${item.fecha}|${etapa}`;
      if (avisados[item.id] !== vigentes[item.id]) nuevos.push({ item, etapa });
    }
    if (nuevos.length) {
      const lineas = nuevos.slice(0, 4).map(textoAviso);
      if (nuevos.length > 4) lineas.push(`y ${nuevos.length - 4} más`);
      await mostrarNotificacion(
        nuevos.length === 1 ? 'Tenés un vencimiento' : `Tenés ${nuevos.length} vencimientos`,
        lineas.join('\n'),
      );
    }
    guardarInfoAvisos({ avisados: vigentes });
    return nuevos.length;
  } finally {
    revisando = false;
  }
}

function revisarPeriodicamente() {
  revisarVersion();
  if (diaMostrado !== hoyISO()) {
    diaMostrado = hoyISO();
    render(); // cambió el día con la app abierta: se actualizan los estados
  }
  revisarAvisos().catch((e) => console.error('No se pudo mostrar el aviso', e));
}

function mensajeAvisos(texto, esError = false) {
  const p = $('#avisos-mensaje');
  p.textContent = texto;
  p.hidden = !texto;
  p.classList.toggle('es-error', esError);
}

function renderAvisos() {
  const estado = estadoAvisos();
  $('#btn-avisos').textContent = estado === 'activo' ? '🔔 Avisos activados' : '🔔 Activar avisos';
  $('#avisos-estado').textContent = {
    activo: 'Los avisos están activados en este navegador.',
    inactivo: 'Los avisos están desactivados. Al activarlos, el navegador te va a pedir permiso.',
    bloqueado: 'El navegador tiene bloqueadas las notificaciones de esta página. Permitilas desde el ícono que está a la izquierda de la dirección y recargá la página.',
    incompatible: 'Este navegador no permite avisos en esta página. Probá desde http://localhost o una dirección https. En iPhone y iPad, primero hay que agregar la página a la pantalla de inicio.',
  }[estado];
  $('#btn-activar-avisos').hidden = estado !== 'inactivo';
  $('#btn-desactivar-avisos').hidden = estado !== 'activo';
  $('#btn-probar-avisos').hidden = estado !== 'activo';
}

async function activarAvisos() {
  mensajeAvisos('');
  const permiso = await Notification.requestPermission();
  if (permiso !== 'granted') {
    renderAvisos();
    if (permiso === 'default') mensajeAvisos('No se activaron: falta aceptar el permiso del navegador.', true);
    return;
  }
  guardarInfoAvisos({ activo: true, avisados: {} });
  renderAvisos();
  try {
    const cantidad = await revisarAvisos();
    if (!cantidad) await mostrarNotificacion('Avisos activados', 'No tenés nada vencido ni por vencer.');
    mensajeAvisos('Listo. Te mandamos un primer aviso: si no lo ves, revisá las notificaciones de Windows o del celular.');
  } catch {
    mensajeAvisos('El navegador no pudo mostrar el aviso.', true);
  }
}

async function probarAvisos() {
  try {
    await mostrarNotificacion('Aviso de prueba', 'Así vas a ver los avisos de tus vencimientos.');
    mensajeAvisos('Aviso de prueba enviado. Si no lo ves, revisá las notificaciones de Windows o del celular.');
  } catch {
    mensajeAvisos('El navegador no pudo mostrar el aviso.', true);
  }
}

// ---------- Calendario externo ----------

// Regla de repetición. Del 29 al 31 se usa el último día posible, porque no todos los meses los tienen.
function reglaRepeticion(item) {
  const dia = Number(item.fecha.slice(8));
  const dias = dia > 28 ? `;BYMONTHDAY=${[28, 29, 30, 31].filter((d) => d <= dia).join(',')};BYSETPOS=-1` : '';
  return `RRULE:FREQ=MONTHLY;INTERVAL=${REPETICIONES[item.repeticion].meses}${dias}${item.cuotas ? `;COUNT=${item.cuotas - item.cuota + 1}` : ''}`;
}

// El formato iCalendar pide líneas de hasta 75 bytes: las largas siguen en otra que empieza con un espacio.
function cortarLinea(linea) {
  const partes = [];
  let parte = '';
  let bytes = 0;
  for (const letra of linea) {
    const n = new TextEncoder().encode(letra).length;
    if (bytes + n > 74) {
      partes.push(parte);
      parte = '';
      bytes = 0;
    }
    parte += letra;
    bytes += n;
  }
  return [...partes, parte].join('\r\n ');
}

function crearCalendario() {
  const escapar = (t) => t.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
  const compacta = (iso) => iso.replaceAll('-', '');
  const ahora = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const usados = new Set();
  const lineas = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vencimientos//ES', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Vencimientos'];
  for (const it of items.filter((x) => !x.pagado)) {
    // El mismo identificador para toda la serie permite que el calendario actualice en vez de duplicar.
    const uid = usados.has(it.serie || it.id) ? it.id : it.serie || it.id;
    usados.add(uid);
    const manana = deISO(it.fecha);
    manana.setDate(manana.getDate() + 1);
    const titulo = escapar(`${tipoDe(it).icono} ${it.descripcion}`);
    const alarma = (cuando) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${titulo}`, `TRIGGER:${cuando}`, 'END:VALARM'];
    const dias = avisoDe(it);
    lineas.push(
      'BEGIN:VEVENT', `UID:${uid}@vencimientos`, `DTSTAMP:${ahora}`, `SEQUENCE:${Math.floor(Date.now() / 60000)}`,
      `DTSTART;VALUE=DATE:${compacta(it.fecha)}`, `DTEND;VALUE=DATE:${compacta(aISO(manana))}`, `SUMMARY:${titulo}`,
      ...(repeticionSiguiente(it) && !it.siguienteCreado ? [reglaRepeticion(it)] : []),
      ...(it.notas ? [`DESCRIPTION:${escapar(it.notas)}`] : []),
      // Los avisos salen a las 9: el evento empieza a las 0.
      ...(dias > 0 ? alarma(`-PT${dias * 24 - 9}H`) : []), ...alarma('PT9H'),
      'END:VEVENT',
    );
  }
  lineas.push('END:VCALENDAR');
  return `${lineas.map(cortarLinea).join('\r\n')}\r\n`;
}

function descargarCalendario() {
  if (!items.some((x) => !x.pagado)) {
    mensajeAvisos('No hay vencimientos sin resolver para descargar.', true);
    return;
  }
  descargarArchivo(crearCalendario(), 'text/calendar;charset=utf-8', 'vencimientos.ics');
  mensajeAvisos('Se descargó el archivo “vencimientos.ics”. Abrilo con tu calendario.');
}

// ---------- Instalación ----------

let pedidoInstalar = null; // permiso del navegador para ofrecer la instalación

function renderInstalar() {
  const instalada = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  $('#btn-instalar').hidden = instalada;
}

async function instalar() {
  if (!pedidoInstalar) {
    $('#dialogo-instalar').showModal();
    return;
  }
  const pedido = pedidoInstalar;
  pedidoInstalar = null; // cada pedido se puede usar una sola vez
  await pedido.prompt();
}

// ---------- Versión ----------

let versionPospuesta = 0; // no se vuelve a avisar de esta versión hasta reabrir la app

// Lee el número de versión del app.js que hay en una dirección. Devuelve 0 si no se puede.
async function leerVersion(direccion) {
  try {
    const respuesta = await fetch(direccion, { cache: 'no-store' });
    if (!respuesta.ok) return 0;
    return Number((await respuesta.text()).match(/^const VERSION = (\d+);/m)?.[1] || 0);
  } catch {
    return 0; // sin conexión: se prueba en la próxima revisión
  }
}

async function revisarVersion() {
  if (!location.protocol.startsWith('http')) return;
  const enEsteServidor = await leerVersion('app.js?version');
  if (enEsteServidor > VERSION) {
    avisarVersion(enEsteServidor, true);
    return;
  }
  // En la PC (XAMPP) los archivos se actualizan con git, así que también se mira la página publicada.
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return;
  const publicada = await leerVersion(`${PAGINA_PUBLICADA}app.js?version`);
  if (publicada > VERSION) avisarVersion(publicada, false);
}

function avisarVersion(nueva, alcanzaConRecargar) {
  if (nueva <= versionPospuesta) return;
  $('#version-nueva').dataset.version = nueva;
  $('#version-nueva-texto').textContent = `Hay una versión nueva: la ${nueva}. Estás usando la ${VERSION}.` +
    (alcanzaConRecargar ? '' : ' Para actualizar, ejecutá “git pull origin main” en la carpeta del proyecto y recargá la página.');
  $('#btn-version-actualizar').hidden = !alcanzaConRecargar;
  $('#version-nueva').hidden = false;
}

async function actualizarVersion() {
  $('#btn-version-actualizar').disabled = true;
  // Se renuevan los archivos guardados por el navegador para que la recarga no use los viejos.
  await Promise.allSettled(['./', 'app.js', 'styles.css', 'sync.js', 'firebase-config.js', 'factura.js', 'gcalendar.js'].map((f) => fetch(f, { cache: 'reload' })));
  location.reload();
}

// ---------- Inicio ----------

function llenarSelects() {
  const opcionesTipo = Object.entries(TIPOS).map(([k, t]) => new Option(`${t.icono} ${t.nombre}`, k));
  $('#campo-tipo').replaceChildren(...opcionesTipo);
  $('#filtro-tipo').replaceChildren(
    new Option('Todos los tipos', ''),
    ...opcionesTipo.map((o) => o.cloneNode(true)),
  );
  $('#campo-repeticion').replaceChildren(
    new Option('No', ''),
    ...Object.entries(REPETICIONES).map(([k, r]) => new Option(r.nombre[0].toUpperCase() + r.nombre.slice(1), k)),
  );
}

llenarSelects();

$('#btn-nuevo').addEventListener('click', () => {
  abrirFormulario(null, { fecha: vista === 'calendario' ? diaElegido : '' });
});
$('#btn-cancelar').addEventListener('click', () => { renovandoId = null; $('#dialogo').close(); });
$('#dialogo').addEventListener('cancel', () => { renovandoId = null; });
$('#formulario').addEventListener('submit', guardarFormulario);
$('#campo-tipo').addEventListener('change', () => {
  $('#campo-aviso').value = TIPOS[$('#campo-tipo').value].aviso;
  actualizarFormularioSegunTipo();
});
for (const id of ['repeticion', 'cuota', 'cuotas']) $(`#campo-${id}`).addEventListener('input', actualizarCuotas);
$('#campo-pagado').addEventListener('change', (ev) => {
  if (ev.target.checked && !$('#campo-fecha-pago').value) $('#campo-fecha-pago').value = hoyISO();
  actualizarFormularioSegunTipo();
});
$('#lista').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-accion]');
  if (b) accionLista(b.dataset.accion, b.dataset.id);
});
$('#filtro-texto').addEventListener('input', renderVista);
$('#filtro-estado').addEventListener('change', renderVista);
$('#filtro-tipo').addEventListener('change', renderVista);
$('#filtro-categoria').addEventListener('change', renderVista);
$('#btn-copia').addEventListener('click', abrirCopia);
$('#btn-cerrar-copia').addEventListener('click', () => $('#dialogo-copia').close());
$('#btn-descargar-copia').addEventListener('click', () => {
  descargarCopia();
  mostrarInicioCopia();
  mensajeCopia('Se descargó la copia. Buscala en tu carpeta de descargas.');
});
$('#btn-elegir-copia').addEventListener('click', () => $('#input-importar').click());
$('#btn-cancelar-restaurar').addEventListener('click', () => {
  mostrarInicioCopia();
  mensajeCopia('Cancelado. No se cambió nada.');
});
$('#btn-restaurar').addEventListener('click', restaurarCopia);
$('#btn-deshacer-copia').addEventListener('click', deshacerRestauracion);
$('#btn-recordatorio-descargar').addEventListener('click', descargarCopia);
$('#btn-recordatorio-despues').addEventListener('click', () => {
  const d = new Date();
  d.setDate(d.getDate() + DIAS_POSPONER_COPIA);
  guardarInfoCopia({ posponer: aISO(d) });
  renderRecordatorioCopia();
});
$('#input-importar').addEventListener('change', (ev) => {
  const archivo = ev.target.files[0];
  if (archivo) elegirCopia(archivo);
  ev.target.value = '';
});

$('#btn-avisos').addEventListener('click', () => {
  mensajeAvisos('');
  renderAvisos();
  $('#dialogo-avisos').showModal();
});
$('#btn-cerrar-avisos').addEventListener('click', () => $('#dialogo-avisos').close());
$('#btn-activar-avisos').addEventListener('click', activarAvisos);
$('#btn-probar-avisos').addEventListener('click', probarAvisos);
$('#btn-desactivar-avisos').addEventListener('click', () => {
  guardarInfoAvisos({ activo: false });
  renderAvisos();
  mensajeAvisos('Avisos desactivados.');
});

for (const b of document.querySelectorAll('[data-vista]')) {
  b.addEventListener('click', () => cambiarVista(b.dataset.vista));
}
$('#btn-mes-anterior').addEventListener('click', () => moverMes(-1));
$('#btn-mes-siguiente').addEventListener('click', () => moverMes(1));
$('#btn-mes-hoy').addEventListener('click', () => elegirDia(hoyISO()));
$('#cal-dias').addEventListener('click', (ev) => {
  const b = ev.target.closest('.cal-dia');
  if (b) elegirDia(b.dataset.fecha);
});

$('#btn-anio-anterior').addEventListener('click', () => elegirAnio(anioGastos - 1));
$('#btn-anio-siguiente').addEventListener('click', () => elegirAnio(anioGastos + 1));
$('#btn-anio-actual').addEventListener('click', () => elegirAnio(new Date().getFullYear()));
$('#btn-anio-completo').addEventListener('click', () => elegirAnio(anioGastos));
$('#gastos-meses').addEventListener('click', (ev) => {
  const b = ev.target.closest('.grafico-mes');
  if (b) elegirMes(Number(b.dataset.mes));
});
window.addEventListener('scroll', () => {
  if (scrollPropio === null || Math.abs(window.scrollY - scrollPropio) > 1) ocultarGlobo();
  scrollPropio = null;
}, { passive: true });

$('#form-pago').addEventListener('submit', confirmarPago);
$('#btn-cancelar-pago').addEventListener('click', () => $('#dialogo-pago').close());
$('#btn-deshacer').addEventListener('click', () => restaurar?.());
$('#btn-calendario-externo').addEventListener('click', descargarCalendario);
$('#btn-excel').addEventListener('click', descargarExcel);
$('#gastos-monedas').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-moneda]');
  if (!b) return;
  monedaGastos = b.dataset.moneda;
  renderVista();
});
$('#form-presupuesto').addEventListener('submit', (ev) => {
  ev.preventDefault();
  cambiarPresupuesto(monedaGastos, Number($('#campo-presupuesto').value) || 0);
});
$('#form-tu-mes').addEventListener('submit', (ev) => {
  ev.preventDefault();
  guardarTuMes();
});
for (const id of ['#pago-monto', '#pago-monto-usd']) $(id).addEventListener('input', mostrarCambioPago);
$('#btn-presupuesto-ocultar').addEventListener('click', () => {
  guardarPresupuesto({ oculto: hoyISO().slice(0, 7) });
  renderAvisoPresupuesto();
});
$('#btn-presupuesto-ver').addEventListener('click', () => cambiarVista('gastos'));

$('#version').textContent = VERSION;
$('#btn-version-actualizar').addEventListener('click', actualizarVersion);
$('#btn-version-despues').addEventListener('click', () => {
  versionPospuesta = Number($('#version-nueva').dataset.version);
  $('#version-nueva').hidden = true;
});

$('#btn-instalar').addEventListener('click', instalar);
$('#btn-cerrar-instalar').addEventListener('click', () => $('#dialogo-instalar').close());
window.addEventListener('beforeinstallprompt', (ev) => {
  ev.preventDefault();
  pedidoInstalar = ev;
});
window.addEventListener('appinstalled', () => { $('#btn-instalar').hidden = true; });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('La app no va a funcionar sin conexión', e));
}

render();
renderAvisos();
renderInstalar();
revisarPeriodicamente();
setInterval(revisarPeriodicamente, MINUTOS_ENTRE_REVISIONES * 60000);
// Otra pestaña cambió los datos.
window.addEventListener('storage', (ev) => {
  if (![CLAVE, CLAVE_PRESUPUESTO, null].includes(ev.key)) return;
  items = cargar();
  render();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) revisarPeriodicamente();
});
