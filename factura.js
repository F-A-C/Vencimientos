'use strict';

// Completa el formulario a partir de la foto o el PDF de una factura.
// Todo se lee en el dispositivo: el archivo no se envía ni se guarda. Las bibliotecas están en lector/.

const LECTOR = new URL('lector/', document.baseURI).href;

// ---------- Interpretar el texto ----------
// Se trabaja con palabras y su posición: { t, x0, x1, y0, y1 }. Un dato se reconoce por la etiqueta que tiene
// a la izquierda o arriba ("Vencimiento", "Total a pagar"). Si no hay etiqueta clara, se deja sin completar.

const NOMBRES_MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const RE_FECHA = /(?<![\d/.-])(\d{1,2})(?:\s?[/.-]\s?|\s)(\d{1,2})\s?[/.-]\s?(\d{4}|\d{2})(?![\d/-]|[.,]\d)|(?<!\d)(\d{1,2})[\s.\/-]+(?:de\s+)?(ene|feb|mar|abr|may|jun|jul|ago|set|sep|oct|nov|dic)[a-z]*\.?[\s.\/-]+(?:de[l]?\s+)?(\d{4}|\d{2})(?!\d)/gi;
const RE_MONTO = /(?<![\d.,/-])((?:u\s?[$s]\s?[$s]|usd|ars|\$)\s*)?(-?)(\d{1,3}(?:[.,]\d{3})+(?:[.,]\s?\d{2})?|\d+[.,]\d{2}|\d+)(-?)(?![\d/%]|[.,-]\d)(\s*(?:usd|u\$s|d[oó]lares)(?!\s*\d))?/gi;

// peso 0: la etiqueta indica que el dato es otra cosa. Las primeras de la lista tienen prioridad.
const ETIQUETAS_FECHA = [
  [/\bc\.?\s?a\.?\s?e\b\.?/, 0],
  [/pr[oó]xim\w*(?!\w*\s+pago)(\s+(venc\w*|vto|cierre|liquidaci[oó]n))?/, 0],
  [/(2\s?(do|°|º|da|\*)\.?|segundo|3\s?er|tercer)\s*(venc\w*|vto)/, 0],
  [/(venc\w*|vto\.?|cierre)\s+(anterior|del per[ií]odo)/, 0],
  [/(venc\w*|vto\.?)\s+(de(l)?\s+)?(la\s+)?(tarjeta|contrato|p[oó]liza)/, 0],
  [/(1\s?(er|°|º|\*)\.?|primer)\s*(venc\w*|vto)/, 12],
  [/(venc\w*|vto\.?)\s+actual/, 12],
  [/fecha\s+de\s+venc\w*|fecha\s+(de\s+)?vto|venc\w*\s+(de(l)?\s+)?(pago|factura)|vto\.?\s+(de(l)?\s+)?(pago|factura)/, 11],
  [/pag(ar|ue|alo|[aá])\s+(antes\s+del?|hasta(\s+el)?)|fecha\s+l[ií]mite|fecha\s+de\s+(pago|d[eé]bito|renovaci[oó]n)|pr[oó]ximo\s+pago|due\s+date/, 9],
  [/\bvenc\w*|\bvence\b|\bvto\b\.?/, 10],
  [/emisi[oó]n|emitid[ao]|cierre|per[ií]odo|desde|hasta|anterior|inicio|lectura|impres\w*|fecha\s+de\s+(factura|consumo)|\bfecha\b/, 0],
];
const ETIQUETAS_MONTO = [
  [/pago\s+m[ií]n\w*|m[ií]nimo/, 0],
  [/sub\s?-?total/, 0],
  [/(saldo|pago|total|resumen|importe|periodo)\s+anterior|su\s+pago|pagos?\s+recibid\w*/, 0],
  [/(2\s?(do|°|º|\*)\.?|segundo)\s*(venc\w*|vto)|total\s+2\w*\s+(venc\w*|vto)/, 0],
  [/total\s+(de\s+)?(impuestos|consumos?|iva|cargos|intereses|percepciones|descuentos?|cuotas)/, 0],
  [/l[ií]mite|neto|\biva\b|i\.v\.a|percep\w*|inter[eé]s\w*|bonific\w*|descuento\w*|cotizaci[oó]n|tipo\s+de\s+cambio/, 0],
  [/(total|importe|monto|saldo)\s+(neto\s+)?a\s+(pagar|abonar|debitar)|total\s+adeudado/, 12],
  [/saldo\s+actual|total\s+(del?\s+)?(resumen|factura|la\s+factura)|importe\s+total|monto\s+total/, 11],
  [/\b(a|que)\s+(pagar|abonar)\b/, 9],
  [/\btotal\b/, 8],
  [/\bimporte\b|\bmonto\b|\bsaldo\b|\bpagaste\b|\bcuota\b|\bprecio\b/, 5],
];

// Se buscan en este orden de importancia: una factura de luz suele nombrar a Visa como forma de pago.
const EMPRESAS = [
  ['factura', 'Edenor|Edesur|Edelap|Edea|EPEC|Metrogas|Naturgy|Camuzzi|Ecogas|Litoral Gas|Gasnor|AySA|Agua y Saneamientos Argentinos|ABSA|Aguas Santafesinas|Aguas Cordobesas|Telecentro|Fibertel|Cablevisi[oó]n|Flow|Personal|Movistar|Claro|Telecom|Tuenti|DirecTV|IPLAN|Metrotel|OSDE|Swiss Medical|Galeno|Medif[eé]|Medicus|Omint'],
  ['suscripcion', 'Netflix|Spotify|Disney\\+?|HBO Max|Paramount\\+?|Amazon Prime|Prime Video|YouTube Premium|Google One|iCloud\\+?|Apple Music|Microsoft 365|Adobe|ChatGPT|OpenAI|Canva|Dropbox|Crunchyroll'],
  ['seguro', 'La Caja|Sancor Seguros|Federaci[oó]n Patronal|San Crist[oó]bal|La Segunda|Rivadavia Seguros|Seguros Rivadavia|Mercantil Andina|Provincia Seguros|Zurich|Allianz|Mapfre|Experta|Berkley|Triunfo Seguros'],
  ['impuesto', 'Monotributo|ARBA|AGIP|ABL|Impuesto Inmobiliario|Impuesto Automotor|Patente|Ingresos Brutos|Bienes Personales|Tasa Municipal|Tasas? por Servicios'],
].map(([tipo, nombres]) => [tipo, new RegExp(`(?<![\\p{L}\\d])(${nombres})(?![\\p{L}\\d])`, 'giu')]);
const RE_TARJETA = /(?<!\p{L})(Visa|Mastercard|Master ?card|American Express|Amex|Cabal|Tarjeta Naranja|Naranja X|Maestro)(?!\p{L})/iu;
const RE_BANCO = /(?<!\p{L})(Galicia|Santander|BBVA|Macro|ICBC|HSBC|Naci[oó]n|Provincia|Ciudad|Patagonia|Supervielle|Credicoop|Brubank|Hipotecario|Comafi|Ual[aá]|Mercado Pago)(?!\p{L})/iu;

function armarLineas(palabras) {
  const lineas = [];
  for (const p of [...palabras].sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1))) {
    const centro = (p.y0 + p.y1) / 2;
    const linea = lineas.findLast((l) => Math.abs(l.centro - centro) < Math.min(l.alto, p.y1 - p.y0) * 0.5);
    if (linea) {
      linea.palabras.push(p);
      linea.centro += (centro - linea.centro) / linea.palabras.length;
    } else lineas.push({ centro, alto: Math.max(p.y1 - p.y0, 1), palabras: [p] });
  }
  lineas.sort((a, b) => a.centro - b.centro);
  for (const l of lineas) {
    l.palabras.sort((a, b) => a.x0 - b.x0);
    l.texto = '';
    for (const p of l.palabras) {
      // Dos columnas lejanas no forman una misma frase.
      if (l.texto) l.texto += p.x0 - l.fin > l.alto * 2.5 ? ' | ' : ' ';
      p.desde = l.texto.length;
      l.texto += p.t;
      l.fin = p.x1;
    }
  }
  return lineas;
}

// Ubica en la página lo que encontró una expresión regular.
function ubicar(linea, indice, desde, largo) {
  const suyas = linea.palabras.filter((p) => p.desde < desde + largo && p.desde + p.t.length > desde);
  return { linea, indice, desde, x0: Math.min(...suyas.map((p) => p.x0)), x1: Math.max(...suyas.map((p) => p.x1)) };
}

function buscarEtiquetas(lineas, tabla) {
  const encontradas = [];
  lineas.forEach((linea, i) => {
    let texto = linea.texto.toLowerCase();
    for (const [re, peso] of tabla) {
      for (const m of texto.matchAll(new RegExp(re.source, 'g'))) {
        encontradas.push({ ...ubicar(linea, i, m.index, m[0].length), peso });
        // Se tapa con el mismo largo para que las posiciones no cambien.
        texto = texto.slice(0, m.index) + '~'.repeat(m[0].length) + texto.slice(m.index + m[0].length);
      }
    }
  });
  return encontradas;
}

// Qué tan cerca está el dato de la etiqueta, de 0 a 1. Vale a la derecha en el mismo renglón, o debajo.
function cercania(dato, etiqueta) {
  const alto = Math.max(dato.linea.alto, etiqueta.linea.alto);
  const dy = (dato.linea.centro - etiqueta.linea.centro) / alto;
  if (dato.linea === etiqueta.linea) {
    const dx = (dato.x0 - etiqueta.x1) / alto;
    return dx < -0.5 ? 0 : 1 / (1 + Math.max(dx, 0) * 0.02);
  }
  if (dy <= 0 || dy > 5) return 0;
  const separados = Math.max(dato.x0 - etiqueta.x1, etiqueta.x0 - dato.x1, 0) / alto;
  const centros = Math.abs((dato.x0 + dato.x1) - (etiqueta.x0 + etiqueta.x1)) / 2 / alto;
  return separados > 1.5 ? 0 : 0.85 / (1 + dy * 0.08 + centros * 0.05);
}

// El dato vale según su etiqueta más cercana: si esa dice que es otra cosa, se descarta.
function elegir(datos, etiquetas) {
  let mejor = null;
  for (const d of datos) {
    let suya = null;
    let cerca = 0;
    for (const e of etiquetas) {
      const mismoRenglon = e.linea === d.linea;
      let c = cercania(d, e);
      // En el mismo renglón manda la etiqueta que está pegada, no la primera.
      if (mismoRenglon && etiquetas.some((o) => o !== e && o.linea === d.linea && o.desde > e.desde && o.desde < d.desde)) c = 0;
      if (c > cerca) [suya, cerca] = [e, c];
    }
    if (!suya?.peso) continue;
    const puntos = suya.peso * cerca;
    if (!mejor || puntos > mejor.puntos + 1e-6) mejor = { ...d, puntos };
  }
  return mejor;
}

function leerFechas(lineas) {
  const fechas = [];
  lineas.forEach((linea, i) => {
    for (const m of linea.texto.matchAll(RE_FECHA)) {
      const dia = Number(m[1] || m[4]);
      const mes = m[2] ? Number(m[2]) : NOMBRES_MES.indexOf(m[5].toLowerCase().replace('set', 'sep')) + 1;
      const anio = Number(m[3] || m[6]) + ((m[3] || m[6]).length === 2 ? 2000 : 0);
      const fecha = new Date(anio, mes - 1, dia);
      if (fecha.getMonth() !== mes - 1 || fecha.getDate() !== dia || Math.abs(anio - new Date().getFullYear()) > 10) continue;
      fechas.push({ ...ubicar(linea, i, m.index, m[0].length), valor: aISO(fecha) });
    }
  });
  return fechas;
}

function aNumero(texto) {
  const limpio = texto.replace(/\s/g, '');
  const decimales = limpio.match(/[.,](\d{2})$/);
  const entero = (decimales ? limpio.slice(0, -3) : limpio).replace(/[.,]/g, '');
  return Number(`${entero}.${decimales ? decimales[1] : '00'}`);
}

function leerMontos(lineas) {
  const montos = [];
  const columnas = [];
  lineas.forEach((linea, i) => {
    for (const m of linea.texto.matchAll(/u\$s|us\$|\busd\b|d[oó]lares|\bpesos\b/gi)) {
      columnas.push({ ...ubicar(linea, i, m.index, m[0].length), moneda: /pesos/i.test(m[0]) ? 'ARS' : 'USD' });
    }
    const sinFechas = linea.texto.replace(RE_FECHA, (m) => '~'.repeat(m.length));
    for (const m of sinFechas.matchAll(RE_MONTO)) {
      const [todo, antes = '', menos, numero, menosAtras, despues = ''] = m;
      const conFormato = /[.,]/.test(numero);
      if (menos || menosAtras || (!conFormato && !antes)) continue; // un número suelto puede ser cualquier cosa
      const valor = aNumero(numero);
      if (!valor) continue;
      const simbolo = antes.trim() ? (/^(\$|ars)$/i.test(antes.trim()) ? 'ARS' : 'USD') : despues.trim() ? 'USD' : '';
      const dondeNumero = m.index + todo.indexOf(numero);
      montos.push({ ...ubicar(linea, i, dondeNumero, numero.length), valor, moneda: simbolo });
    }
  });
  // Sin símbolo, la moneda sale del título de la columna, si lo hay.
  for (const m of montos) {
    if (m.moneda) continue;
    const encima = columnas.filter((c) => c.indice < m.indice && c.x0 < m.x1 && c.x1 > m.x0);
    m.moneda = encima.at(-1)?.moneda || 'ARS';
  }
  return montos;
}

function leerEmpresa(lineas) {
  const texto = lineas.map((l) => l.texto).join('\n');
  const senias = [/saldo\s+actual/i, /pago\s+m[ií]n/i, /cierre/i, /l[ií]mite\s+de\s+(compra|cr[eé]dito)/i, /resumen\s+de\s+(cuenta|tarjeta)/i];
  const tarjeta = texto.match(RE_TARJETA);
  if (tarjeta && senias.filter((re) => re.test(texto)).length >= 2) {
    const banco = texto.match(RE_BANCO);
    return { tipo: 'tarjeta', descripcion: banco ? `${tarjeta[1]} ${banco[1]}` : tarjeta[1] };
  }
  // Gana la que más se repite y la que está más arriba y en letra más grande.
  const puntos = new Map();
  const alto = lineas.map((l) => l.alto).sort((a, b) => a - b)[Math.floor(lineas.length / 2)] || 1;
  lineas.forEach((l, i) => {
    for (const [tipo, re] of EMPRESAS) {
      for (const m of l.texto.matchAll(re)) {
        if (/^(personal|claro|ciudad|flow|patente|adobe)$/i.test(m[1]) && m[1][0] === m[1][0].toLowerCase()) continue;
        const clave = m[1].toLowerCase();
        const previo = puntos.get(clave) || { tipo, descripcion: m[1], total: 0 };
        previo.total += 1 + 3 * (1 - i / lineas.length) + Math.min(l.alto / alto, 4);
        puntos.set(clave, previo);
      }
    }
  });
  const mejor = [...puntos.values()].sort((a, b) => b.total - a.total)[0];
  if (mejor) return { tipo: mejor.tipo, descripcion: mejor.descripcion };
  const sociedad = texto.match(/(?:^|\n|\| )([\p{L}\d][\p{L}\d .&'-]{2,50}?)\s+(?:S\.?\s?A\.?|S\.?\s?R\.?\s?[LI1]\.?|S\.?A\.?S\.?)(?=[\s,.|]|$)/iu);
  return { tipo: '', descripcion: sociedad ? sociedad[1].trim() : '' };
}

function interpretarFactura(palabras) {
  const lineas = armarLineas(palabras.filter((p) => p.t.trim()));
  const montos = leerMontos(lineas);
  const etiquetas = buscarEtiquetas(lineas, ETIQUETAS_MONTO);
  const empresa = leerEmpresa(lineas);
  // En un resumen de tarjeta las cuotas son de cada compra, no del resumen.
  const cuota = empresa.tipo !== 'tarjeta' && lineas.map((l) => l.texto.match(/\bcuota\s*(?:n[°ºro.]*\s*)?(\d{1,2})\s*(?:de|\/)\s*(\d{1,2})(?![\d/])/i)).find(Boolean);
  const enCuotas = cuota && Number(cuota[1]) >= 1 && Number(cuota[1]) <= Number(cuota[2]);
  return {
    ...empresa,
    cuota: enCuotas ? Number(cuota[1]) : null,
    cuotas: enCuotas ? Number(cuota[2]) : null,
    fecha: elegir(leerFechas(lineas), buscarEtiquetas(lineas, ETIQUETAS_FECHA))?.valor || '',
    monto: elegir(montos.filter((m) => m.moneda === 'ARS'), etiquetas)?.valor ?? null,
    montoUsd: elegir(montos.filter((m) => m.moneda === 'USD'), etiquetas)?.valor ?? null,
  };
}

const datosUtiles = (d) => (d.fecha ? 1 : 0) + (d.monto || d.montoUsd ? 1 : 0);

// ---------- Leer el archivo ----------

let tesseract = null; // promesa del lector, para prepararlo una sola vez

function prepararTesseract(alAvanzar) {
  prepararTesseract.alAvanzar = alAvanzar;
  tesseract ||= (async () => {
    await new Promise((listo, falla) => {
      const s = document.createElement('script');
      s.src = `${LECTOR}tesseract.js`;
      s.onload = listo;
      s.onerror = () => falla(new Error('descarga'));
      document.head.append(s);
    });
    return Tesseract.createWorker('spa', 1, {
      workerPath: `${LECTOR}tesseract-worker.js`,
      corePath: `${LECTOR}tesseract-core.js`,
      langPath: LECTOR.replace(/\/$/, ''),
      workerBlobURL: false,
      cacheMethod: 'none',
      logger: (m) => { if (m.status === 'recognizing text') prepararTesseract.alAvanzar(m.progress); },
    });
  })().catch((error) => {
    tesseract = null; // para poder reintentar
    throw Object.assign(new Error('No se pudo cargar el lector. Revisá tu conexión y probá de nuevo.'), { causa: error, visible: true });
  });
  return tesseract;
}

// Pasa la imagen a grises y a un tamaño cómodo para leer, con el giro indicado.
function prepararImagen(imagen, giro = 0) {
  const lado = Math.max(imagen.width, imagen.height);
  const escala = Math.min(Math.max(1800 / lado, 1), 2600 / lado, 2.5);
  const [ancho, alto] = [Math.round(imagen.width * escala), Math.round(imagen.height * escala)];
  const lienzo = document.createElement('canvas');
  [lienzo.width, lienzo.height] = giro % 180 ? [alto, ancho] : [ancho, alto];
  const c = lienzo.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, lienzo.width, lienzo.height);
  c.translate(lienzo.width / 2, lienzo.height / 2);
  c.rotate((giro * Math.PI) / 180);
  c.imageSmoothingQuality = 'high';
  c.drawImage(imagen, -ancho / 2, -alto / 2, ancho, alto);
  return lienzo;
}

async function leerImagen(imagen, avisar) {
  avisar('Preparando el lector… La primera vez puede tardar.');
  const lector = await prepararTesseract(() => {});
  let mejor = null;
  // Si no se entiende casi nada, puede ser que la foto esté acostada.
  for (const giro of [0, 90, 270]) {
    prepararTesseract.alAvanzar = (p) => avisar(`${giro ? 'Probando con la foto girada' : 'Leyendo'}… ${Math.round(p * 100)}%`);
    const { data } = await lector.recognize(prepararImagen(imagen, giro), { rotateAuto: true }, { blocks: true, text: false });
    const palabras = (data.blocks || []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).flatMap((l) => l.words)
      .map((w) => ({ t: w.text, ...w.bbox }));
    const datos = interpretarFactura(palabras);
    if (!mejor || datosUtiles(datos) > datosUtiles(mejor)) mejor = datos;
    if (datosUtiles(mejor) || data.confidence > 60) break;
  }
  return mejor;
}

async function leerPdf(archivo, avisar) {
  avisar('Leyendo el PDF…');
  const pdfjs = await import(`${LECTOR}pdf.js`);
  pdfjs.GlobalWorkerOptions.workerSrc = `${LECTOR}pdf-worker.js`;
  const tarea = pdfjs.getDocument({ data: await archivo.arrayBuffer(), isEvalSupported: false });
  try {
    const pdf = await tarea.promise;
    let mejor = null;
    let conTexto = false;
    for (let n = 1; n <= Math.min(pdf.numPages, 3) && datosUtiles(mejor || {}) < 2; n++) {
      const pagina = await pdf.getPage(n);
      const { height } = pagina.getViewport({ scale: 1 });
      const { items: textos } = await pagina.getTextContent();
      const palabras = textos.flatMap((it) => {
        const alto = it.height || Math.abs(it.transform[3]) || 10;
        const ancho = it.width / Math.max(it.str.length, 1);
        return [...it.str.matchAll(/\S+/g)].map((m) => ({
          t: m[0],
          x0: it.transform[4] + m.index * ancho,
          x1: it.transform[4] + (m.index + m[0].length) * ancho,
          y0: height - it.transform[5] - alto,
          y1: height - it.transform[5],
        }));
      });
      if (palabras.length > 10) conTexto = true;
      const datos = interpretarFactura(palabras);
      if (!mejor || datosUtiles(datos) > datosUtiles(mejor)) mejor = datos;
    }
    if (conTexto) return mejor;
    // Es un escaneo: la página es una imagen.
    const pagina = await pdf.getPage(1);
    const base = pagina.getViewport({ scale: 1 });
    const viewport = pagina.getViewport({ scale: 2200 / Math.max(base.width, base.height) });
    const lienzo = document.createElement('canvas');
    [lienzo.width, lienzo.height] = [viewport.width, viewport.height];
    await pagina.render({ canvas: lienzo, canvasContext: lienzo.getContext('2d'), viewport }).promise;
    return await leerImagen(lienzo, avisar);
  } catch (error) {
    if (error.name === 'PasswordException') throw Object.assign(new Error('El PDF tiene contraseña. Abrilo y subí una captura de pantalla.'), { visible: true });
    throw error;
  } finally {
    tarea.destroy();
  }
}

async function leerArchivo(archivo, avisar) {
  if (archivo.type === 'application/pdf' || /\.pdf$/i.test(archivo.name)) return leerPdf(archivo, avisar);
  const imagen = await createImageBitmap(archivo).catch(() => {
    throw Object.assign(new Error('No se pudo abrir la imagen. Probá con una foto JPG o PNG, o con un PDF.'), { visible: true });
  });
  return leerImagen(imagen, avisar);
}

// ---------- Formulario ----------

let lecturaActual = 0; // si se cierra el formulario o se elige otro archivo, la lectura anterior se descarta

function mensajeFactura(texto, error = false) {
  $('#factura-estado').textContent = texto;
  $('#factura-estado').hidden = !texto;
  $('#factura-estado').classList.toggle('es-error', error);
}

function limpiarFactura() {
  lecturaActual++;
  mensajeFactura('');
  $('#factura-existente').hidden = true;
  $('#btn-factura').disabled = false;
  document.querySelectorAll('#formulario .completado').forEach((c) => c.classList.remove('completado'));
}

const simplificar = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Los vencimientos ya cargados de la misma empresa, del más nuevo al más viejo.
function buscarConocidos(empresa) {
  const clave = simplificar(empresa);
  if (clave.length < 3) return [];
  const deEmpresa = items.filter((it) => simplificar(it.empresa) === clave);
  const conocidos = deEmpresa.length ? deEmpresa : items.filter((it) => ` ${simplificar(it.descripcion)} `.includes(` ${clave} `));
  return conocidos.sort((a, b) => b.fecha.localeCompare(a.fecha));
}

function marcarCompletado(sel, valor) {
  $(sel).value = valor;
  $(sel).classList.add('completado');
}

function completarFechaYMontos(datos) {
  if (datos.fecha) marcarCompletado('#campo-fecha', datos.fecha);
  if (datos.monto) marcarCompletado('#campo-monto', datos.monto);
  if (datos.montoUsd) marcarCompletado('#campo-monto-usd', datos.montoUsd);
}

// Si la factura es de un vencimiento que ya está cargado, conviene actualizarlo y no crear otro.
function ofrecerExistente(conocidos, datos) {
  const dias = (it) => Math.abs(deISO(it.fecha) - deISO(datos.fecha)) / 86400000;
  const pagado = conocidos.find((it) => it.pagado && it.fecha === datos.fecha);
  const pendiente = conocidos.filter((it) => !it.pagado && dias(it) <= 20).sort((a, b) => dias(a) - dias(b))[0];
  const cual = pagado || pendiente;
  if (!cual) return;
  $('#factura-existente').hidden = false;
  $('#factura-existente-texto').textContent = `Ya tenés “${cual.descripcion}” ${cual === pagado ? 'resuelto' : 'sin resolver'}, con vencimiento el ${formatoFecha.format(deISO(cual.fecha))}.`;
  $('#btn-factura-actualizar').hidden = cual === pagado;
  $('#btn-factura-actualizar').onclick = () => {
    const actual = items.find((x) => x.id === cual.id); // pudo cambiar en otro dispositivo
    limpiarFactura();
    if (!actual) return mensajeFactura('Ese vencimiento ya no está. Podés guardar este como nuevo.', true);
    llenarFormulario({ ...actual, empresa: datos.descripcion });
    completarFechaYMontos(datos);
    mensajeFactura('Vas a actualizar el que ya tenías. Revisá los campos marcados y guardá.');
  };
}

function completarFormulario(datos) {
  const completar = marcarCompletado;
  const esNuevo = !$('#campo-id').value && !renovandoId;
  const conocidos = esNuevo && datos.descripcion ? buscarConocidos(datos.descripcion) : [];
  // Con dos servicios de la misma empresa (dos casas, dos tarjetas) no se puede saber cuál es.
  const varios = new Set(conocidos.map((it) => `${it.descripcion}|${it.categoria}`)).size > 1;
  const previo = varios ? null : conocidos[0];
  let recordado = '';
  // La descripción y el tipo que ya estén puestos se respetan.
  if (!$('#campo-descripcion').value.trim() && datos.descripcion) {
    completar('#campo-descripcion', previo?.descripcion || datos.descripcion);
    if (previo?.tipo || datos.tipo) {
      completar('#campo-tipo', previo?.tipo || datos.tipo);
      $('#campo-tipo').dispatchEvent(new Event('change'));
    }
    if (previo) {
      if (previo.categoria && !$('#campo-categoria').value) completar('#campo-categoria', previo.categoria);
      if (previo.repeticion && !$('#campo-repeticion').value) completar('#campo-repeticion', previo.repeticion);
      completar('#campo-aviso', avisoDe(previo));
      recordado = ' Usé el nombre, el grupo y la repetición de la última vez.';
    }
  }
  if (datos.descripcion) $('#campo-empresa').value = datos.descripcion;
  completarFechaYMontos(datos);
  if (datos.cuotas && !$('#campo-cuotas').value) {
    if (!$('#campo-repeticion').value) completar('#campo-repeticion', 'mensual');
    completar('#campo-cuota', datos.cuota);
    completar('#campo-cuotas', datos.cuotas);
  }
  actualizarCuotas();
  if (varios) recordado = ` Tenés varios de ${datos.descripcion}: revisá el nombre y el grupo.`;
  if (!varios && datos.fecha) ofrecerExistente(conocidos, datos);

  const faltan = [
    !$('#campo-descripcion').value.trim() && 'el nombre',
    !datos.fecha && 'el vencimiento',
    !datos.monto && !datos.montoUsd && 'el total',
  ].filter(Boolean);
  if (faltan.length === 3) {
    mensajeFactura('No pude reconocer los datos. Probá con una foto más nítida y derecha, o completalos a mano.', true);
    return;
  }
  const lista = new Intl.ListFormat('es').format(faltan);
  mensajeFactura(`Revisá los campos marcados antes de guardar: puede haber números mal leídos.${recordado}${faltan.length ? ` No encontré ${lista}.` : ''}`);
}

$('#btn-factura').addEventListener('click', () => $('#archivo-factura').click());
$('#archivo-factura').addEventListener('change', (ev) => {
  const [archivo] = ev.target.files;
  if (archivo) procesarArchivo(archivo);
  ev.target.value = '';
});

async function procesarArchivo(archivo) {
  limpiarFactura();
  const lectura = lecturaActual;
  const vigente = () => lectura === lecturaActual;
  $('#btn-factura').disabled = true;
  try {
    const datos = await leerArchivo(archivo, (texto) => { if (vigente()) mensajeFactura(texto); });
    if (vigente()) completarFormulario(datos);
  } catch (error) {
    console.error('No se pudo leer la factura', error);
    if (vigente()) mensajeFactura(error.visible ? error.message : 'No se pudo leer el archivo. Probá con otra foto o completá los datos a mano.', true);
  } finally {
    if (vigente()) $('#btn-factura').disabled = false;
  }
}
$('#dialogo').addEventListener('close', limpiarFactura);

// ---------- Compartir desde otra app ----------

// El archivo lo deja sw.js. Se borra apenas se toma, y también si quedó alguno sin usar.
async function abrirCompartido() {
  const COMPARTIDO = 'vencimientos-compartido';
  if (!('caches' in window)) return;
  if (!new URLSearchParams(location.search).has('compartido')) {
    await caches.delete(COMPARTIDO);
    return;
  }
  history.replaceState(null, '', location.pathname);
  const respuesta = await (await caches.open(COMPARTIDO)).match('archivo');
  const contenido = await respuesta?.blob();
  await caches.delete(COMPARTIDO);
  abrirFormulario(null);
  if (!contenido) return mensajeFactura('No llegó el archivo. Probá elegirlo con el botón de arriba.', true);
  await procesarArchivo(new File([contenido], decodeURIComponent(respuesta.headers.get('x-nombre') || ''), { type: contenido.type }));
}
abrirCompartido().catch((error) => console.error('No se pudo abrir lo compartido', error));
