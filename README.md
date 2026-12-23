# Vencimientos

App web simple para controlar vencimientos: facturas, tarjetas de crédito, impuestos, suscripciones, seguros, documentos, licencias y más.

Está hecha solo con HTML, CSS y JavaScript, sin servidor ni base de datos, así que funciona en **GitHub Pages**. También funciona en XAMPP o abriendo `index.html` directamente.

## Funciones

- Alta, edición y borrado de vencimientos: tipo, descripción, fecha, monto (opcional), grupo y notas.
- Tipos: factura o servicio, tarjeta de crédito, impuesto, suscripción, seguro, documento, licencia y otro.
  - Los pagos se marcan con **✓ Pagar**.
  - Los documentos y las licencias se marcan con **✓ Renovar**, que pide la nueva fecha de vencimiento.
- **✓ Pagar** pide el monto y la fecha de pago, que se pueden corregir con **Editar**. Los pagados antes de esta versión no la tienen y cuentan por su vencimiento.
- Aviso configurable por vencimiento: cuántos días antes pasa a **Por vencer** (por defecto 7 para pagos, 15 para seguros y 60 para documentos y licencias).
- Estados automáticos: **Vencido**, **Vence hoy**, **Por vencer**, **Pendiente** y **Pagado / Renovado / Hecho**.
- Resumen con la cantidad y el total de cada estado.
- Búsqueda y filtros por estado, tipo y grupo.
- Vencimientos que se repiten (mensual, bimestral, trimestral, semestral, anual o cada 2, 3, 5 o 10 años): al marcar uno como pagado se crea el siguiente.
- Los datos cargados con la versión anterior se conservan y quedan como tipo "Factura / servicio".
- **Vista de calendario**: el mes completo con los vencimientos de cada día. Al tocar un día se ven sus vencimientos y **+ Nuevo** propone esa fecha. Las próximas repeticiones aparecen como previstas.
- **Resumen de gastos**: totales del año o de un mes, separados en pagado y sin pagar, con gráficos por mes y por tipo y una tabla con el detalle. Lo pagado cuenta en el mes en que se pagó; lo que falta pagar, en el mes en que vence.
- Montos en pesos, en dólares o en los dos a la vez (por ejemplo, el resumen de una tarjeta). Los totales de cada moneda van por separado, sin conversión.
- **Completar con foto o PDF**: lee el nombre, el vencimiento y el total de una factura y completa el formulario para que lo revises. Se lee en el dispositivo: el archivo no se envía ni se guarda. La primera vez descarga el lector (unos 8 MB).
- **Compartir con la app**: en Android, con la app instalada, se puede compartir una foto o un PDF desde Gmail, WhatsApp o la galería y se abre el formulario completado.
- **Recuerda cada empresa**: la próxima factura toma el nombre, el tipo, el grupo y la repetición de la anterior. Si ya está cargada, ofrece actualizarla.
- **Cuotas** (por ejemplo, 3 de 12): avanzan solas con cada pago y terminan en la última.
- **Google Calendar** (opcional, con la cuenta): crea un calendario “Vencimientos” que avisa a las 9 aunque la app esté cerrada. La app solo puede tocar ese calendario. Google da el permiso por una hora: si después hay cambios, se pasan con **Actualizar**.
- **Tu mes**: con el sueldo o ingreso cargado muestra cuánto queda, compara con el mes anterior y suma los dólares a la cotización que pongas. El ingreso y la cotización valen desde el mes en que se cargan y se sincronizan con la cuenta.
- **Aumentos**: marca lo que vino más caro que la vez anterior.
- **Presupuesto por mes** para cada moneda, con aviso si te pasás. Se sincroniza con la cuenta, pero no va en la copia de seguridad.
- **Descargar para Excel**: los gastos del año o del mes en un archivo CSV.
- **Descargar para el calendario** (en Avisos): un archivo `.ics` para Google Calendar o el calendario del celular, que avisan con la app cerrada.
- **Deshacer** durante 10 segundos después de pagar, desmarcar o borrar. Al desmarcar un pago que se repite, se quita el siguiente que se había creado.
- **App instalable** en la PC y el celular con **Instalar app**: se abre en su propia ventana y funciona sin conexión.
- **Número de versión** al lado del nombre y aviso cuando hay una nueva. En la página publicada se actualiza con un botón; en XAMPP, con `git pull`.
- **Avisos en el navegador** (opcionales): una notificación cuando un vencimiento entra en "Por vencer", el día anterior, el mismo día y cuando ya venció.
  - Llegan solo mientras la app está abierta en alguna pestaña; si estaba cerrada, avisa al abrirla.
  - Se activan por separado en cada navegador. Necesitan `http://localhost` o una dirección `https`.
- **Copia de seguridad**: descarga todos los vencimientos en un archivo JSON y permite restaurarlos.
  - Al restaurar se elige entre agregar los que faltan o reemplazar todo, y la última restauración se puede deshacer.
  - Si hay cambios y pasaron 30 días desde la última copia (o nunca se hizo una), aparece un recordatorio.
  - Los archivos de la versión anterior (Exportar) también sirven.
- Modo oscuro automático y diseño adaptado al celular.

## Dónde se guardan los datos

En el `localStorage` del navegador. Eso significa que:

- Cada navegador y cada dispositivo tiene sus propios datos. Para pasarlos a otro, descargá una copia y restaurala ahí.
- Si borrás los datos del navegador, se pierden. Usá **Copia de seguridad** para descargar un archivo y guardalo en otro lugar.

## Cuentas y sincronización

Es opcional: sin `firebase-config.js` configurado, la app no ofrece cuentas y todo queda en el navegador.

1. En https://console.firebase.google.com creá un proyecto.
2. En **Authentication**, habilitá **Google** y, si querés, **Correo electrónico/contraseña**. En **Configuración > Dominios autorizados**, agregá los dominios donde se usa la app (por ejemplo `f-a-c.github.io` y `localhost`).
3. En **Firestore Database**, creá la base en modo de producción y pegá en **Reglas** el contenido de `firestore.rules`, con el identificador de tu cuenta (está en **Authentication → Usuarios**; una vez dentro de la app, también con **Cuenta → Copiar reglas**). Así ninguna otra cuenta puede usar la base.
4. Para Google Calendar, habilitá **Google Calendar API** en https://console.cloud.google.com/apis/library/calendar-json.googleapis.com
5. Agregá una app **Web** y copiá su configuración en `firebase-config.js`.

Los datos quedan en el dispositivo y en el documento `usuarios/<cuenta>`. Sin conexión la app funciona igual y sincroniza al volver. También se sincroniza el presupuesto. Cada día con cambios se guarda una copia automática en `usuarios/<cuenta>/copias`, y se conservan las últimas 30. Los avisos se activan en cada dispositivo.

## Archivos

- `gcalendar.js`: avisos en Google Calendar.
- `factura.js` y `lector/`: lectura de fotos y PDF. En `lector/` están las bibliotecas de terceros (ver `lector/LEEME.md`).
- `sync.js`, `firebase-config.js` y `firestore.rules`: cuentas y sincronización.
- `index.html`, `styles.css`, `app.js`: la app.
- `manifest.json` e `iconos/`: nombre e íconos de la app instalada.
- `sw.js`: uso sin conexión y avisos. Si agregás un archivo que la app necesita, sumalo a la lista `ARCHIVOS` y subí el número de `CACHE`.

## Publicar una versión nueva

Sumá 1 a `VERSION` al principio de `app.js` antes de subir los cambios a `main`. Si no cambia, las apps abiertas no avisan. En `localhost`, la app consulta la página publicada para saber si hay una versión más nueva.

## Publicar en GitHub Pages

1. En el repositorio, entrá a **Settings → Pages**.
2. En **Source** elegí **Deploy from a branch**.
3. Elegí la rama `main` y la carpeta `/ (root)`, y guardá.
4. A los pocos minutos queda disponible en `https://f-a-c.github.io/Vencimientos/`.
