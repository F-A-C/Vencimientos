# Vencimientos

App web simple para controlar vencimientos: facturas, impuestos, servicios y documentos.

Está hecha solo con HTML, CSS y JavaScript, sin servidor ni base de datos, así que funciona en **GitHub Pages**. También funciona en XAMPP o abriendo `index.html` directamente.

## Funciones

- Alta, edición y borrado de vencimientos: descripción, fecha, monto, categoría y notas.
- Estados automáticos: **Vencido**, **Vence hoy**, **Próximo** (7 días o menos), **Pendiente** y **Pagado**.
- Resumen con la cantidad y el total de cada estado.
- Búsqueda y filtros por estado y por categoría.
- Vencimientos que se repiten (mensual, bimestral, trimestral, semestral o anual): al marcar uno como pagado se crea el siguiente.
- Exportar e importar los datos en JSON.
- Modo oscuro automático y diseño adaptado al celular.

## Dónde se guardan los datos

En el `localStorage` del navegador. Eso significa que:

- Cada navegador y cada dispositivo tiene sus propios datos.
- Si borrás los datos del navegador, se pierden. Usá **Exportar** para tener una copia.

## Publicar en GitHub Pages

1. En el repositorio, entrá a **Settings → Pages**.
2. En **Source** elegí **Deploy from a branch**.
3. Elegí la rama `main` y la carpeta `/ (root)`, y guardá.
4. A los pocos minutos queda disponible en `https://f-a-c.github.io/Vencimientos/`.
