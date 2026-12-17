'use strict';

const CLAVE = 'vencimientos.v1';
const DIAS_PROXIMO = 7;
const MESES_REPETICION = { mensual: 1, bimestral: 2, trimestral: 3, semestral: 6, anual: 12 };
const ETIQUETA_ESTADO = { vencido: 'Vencido', hoy: 'Vence hoy', proximo: 'Próximo', pendiente: 'Pendiente', pagado: 'Pagado' };

const $ = (sel) => document.querySelector(sel);
const formatoMoneda = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' });
const formatoFecha = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });

let items = cargar();

// ---------- Datos ----------

function cargar() {
  try {
    const datos = JSON.parse(localStorage.getItem(CLAVE));
    return Array.isArray(datos) ? datos : [];
  } catch {
    return [];
  }
}

function guardar() {
  localStorage.setItem(CLAVE, JSON.stringify(items));
}

function nuevoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ---------- Fechas ----------

function hoyISO() {
  const d = new Date();
  return aISO(d);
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
  if (dias <= DIAS_PROXIMO) return 'proximo';
  return 'pendiente';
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
  renderResumen();
  renderCategorias();
  renderLista();
}

function renderResumen() {
  const grupos = { vencido: [], proximo: [], pendiente: [], pagado: [] };
  for (const it of items) {
    const e = estadoDe(it);
    grupos[e === 'hoy' ? 'proximo' : e].push(it);
  }
  const total = (lista) => lista.reduce((s, it) => s + (Number(it.monto) || 0), 0);
  const pintar = (id, lista) => {
    $(`#res-${id}`).textContent = lista.length;
    const t = total(lista);
    $(`#res-${id}-monto`).textContent = t ? formatoMoneda.format(t) : '';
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
  select.replaceChildren(new Option('Todas las categorías', ''), ...cats.map((c) => new Option(c, c)));
  select.value = cats.includes(actual) ? actual : '';
  $('#lista-categorias').replaceChildren(...cats.map((c) => new Option(c)));
}

function filtrados() {
  const texto = $('#filtro-texto').value.trim().toLowerCase();
  const estado = $('#filtro-estado').value;
  const categoria = $('#filtro-categoria').value;

  return items
    .filter((it) => {
      const e = estadoDe(it);
      if (estado === 'activos' && e === 'pagado') return false;
      if (estado === 'proximo' && e !== 'proximo' && e !== 'hoy') return false;
      if (!['todos', 'activos', 'proximo'].includes(estado) && e !== estado) return false;
      if (categoria && it.categoria !== categoria) return false;
      if (texto) {
        const enTexto = `${it.descripcion} ${it.categoria || ''} ${it.notas || ''}`.toLowerCase();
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

function renderLista() {
  const lista = filtrados();
  const tbody = $('#lista');
  tbody.replaceChildren();
  $('#vacio').hidden = lista.length > 0;

  for (const it of lista) {
    const e = estadoDe(it);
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
      r.textContent = ` ↻ ${it.repeticion}`;
      desc.append(r);
    }
    if (it.notas) {
      const n = document.createElement('span');
      n.className = 'notas';
      n.textContent = it.notas;
      desc.append(n);
    }

    const badge = document.createElement('span');
    badge.className = `estado estado-${e === 'hoy' ? 'vencido' : e}`;
    badge.textContent = ETIQUETA_ESTADO[e];

    const acciones = document.createElement('div');
    acciones.append(
      it.pagado
        ? boton('Desmarcar', 'despagar', it.id, 'Marcar como no pagado')
        : boton('✓ Pagar', 'pagar', it.id, 'Marcar como pagado'),
      boton('Editar', 'editar', it.id),
      boton('Borrar', 'borrar', it.id),
    );

    tr.append(
      celda(fecha),
      celda(desc),
      celda(it.categoria || '—'),
      celda(it.monto ? formatoMoneda.format(it.monto) : '—', 'num'),
      celda(badge),
      celda(acciones, 'acciones'),
    );
    tbody.append(tr);
  }
}

// ---------- Acciones ----------

function abrirFormulario(item) {
  $('#dialogo-titulo').textContent = item ? 'Editar vencimiento' : 'Nuevo vencimiento';
  $('#campo-id').value = item?.id || '';
  $('#campo-descripcion').value = item?.descripcion || '';
  $('#campo-fecha').value = item?.fecha || hoyISO();
  $('#campo-monto').value = item?.monto ?? '';
  $('#campo-categoria').value = item?.categoria || '';
  $('#campo-repeticion').value = item?.repeticion || '';
  $('#campo-notas').value = item?.notas || '';
  $('#campo-pagado').checked = !!item?.pagado;
  $('#dialogo').showModal();
  $('#campo-descripcion').focus();
}

function guardarFormulario() {
  const id = $('#campo-id').value;
  const monto = $('#campo-monto').value;
  const datos = {
    descripcion: $('#campo-descripcion').value.trim(),
    fecha: $('#campo-fecha').value,
    monto: monto === '' ? null : Number(monto),
    categoria: $('#campo-categoria').value.trim(),
    repeticion: $('#campo-repeticion').value,
    notas: $('#campo-notas').value.trim(),
    pagado: $('#campo-pagado').checked,
  };
  if (!datos.descripcion || !datos.fecha) return;

  if (id) {
    const it = items.find((x) => x.id === id);
    const yaEstabaPagado = it.pagado;
    Object.assign(it, datos);
    if (!yaEstabaPagado && datos.pagado) crearSiguiente(it);
  } else {
    const it = { id: nuevoId(), ...datos };
    items.push(it);
    if (datos.pagado) crearSiguiente(it);
  }
  guardar();
  render();
}

// Al pagar un vencimiento que se repite, se crea el próximo automáticamente.
function crearSiguiente(item) {
  const meses = MESES_REPETICION[item.repeticion];
  if (!meses || item.siguienteCreado) return;
  const fecha = sumarMeses(item.fecha, meses);
  items.push({ ...item, id: nuevoId(), fecha, pagado: false, siguienteCreado: false });
  item.siguienteCreado = true;
}

function accionLista(accion, id) {
  const it = items.find((x) => x.id === id);
  if (!it) return;
  if (accion === 'editar') return abrirFormulario(it);
  if (accion === 'pagar') {
    it.pagado = true;
    crearSiguiente(it);
  } else if (accion === 'despagar') {
    it.pagado = false;
  } else if (accion === 'borrar') {
    if (!confirm(`¿Borrar "${it.descripcion}"?`)) return;
    items = items.filter((x) => x.id !== id);
  }
  guardar();
  render();
}

function exportar() {
  const blob = new Blob([JSON.stringify(items, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `vencimientos-${hoyISO()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function importar(archivo) {
  const lector = new FileReader();
  lector.onload = () => {
    try {
      const datos = JSON.parse(lector.result);
      if (!Array.isArray(datos)) throw new Error('formato');
      const validos = datos
        .filter((d) => d && typeof d.descripcion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.fecha))
        .map((d) => ({
          id: typeof d.id === 'string' ? d.id : nuevoId(),
          descripcion: d.descripcion,
          fecha: d.fecha,
          monto: d.monto == null || d.monto === '' ? null : Number(d.monto),
          categoria: typeof d.categoria === 'string' ? d.categoria : '',
          repeticion: MESES_REPETICION[d.repeticion] ? d.repeticion : '',
          notas: typeof d.notas === 'string' ? d.notas : '',
          pagado: !!d.pagado,
          siguienteCreado: !!d.siguienteCreado,
        }));
      const reemplazar = items.length === 0 ||
        confirm(`Se encontraron ${validos.length} vencimientos.\n\nAceptar: reemplazar los actuales.\nCancelar: agregarlos a los actuales.`);
      if (reemplazar) {
        items = validos;
      } else {
        const ids = new Set(items.map((x) => x.id));
        items.push(...validos.filter((v) => !ids.has(v.id)));
      }
      guardar();
      render();
    } catch {
      alert('No se pudo leer el archivo. Asegurate de que sea un JSON exportado desde esta app.');
    }
  };
  lector.readAsText(archivo);
}

// ---------- Eventos ----------

$('#btn-nuevo').addEventListener('click', () => abrirFormulario(null));
$('#btn-cancelar').addEventListener('click', () => $('#dialogo').close());
$('#formulario').addEventListener('submit', guardarFormulario);
$('#lista').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-accion]');
  if (b) accionLista(b.dataset.accion, b.dataset.id);
});
$('#filtro-texto').addEventListener('input', renderLista);
$('#filtro-estado').addEventListener('change', renderLista);
$('#filtro-categoria').addEventListener('change', renderLista);
$('#btn-exportar').addEventListener('click', exportar);
$('#input-importar').addEventListener('change', (ev) => {
  const archivo = ev.target.files[0];
  if (archivo) importar(archivo);
  ev.target.value = '';
});

render();
