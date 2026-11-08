# 🛒 Compras Super

Lista de supermercado para comprar online que **aprende de tus compras**. Es una app web
(PWA): funciona sin conexión, se instala en el celular ("Agregar a pantalla de inicio")
y guarda todo en el dispositivo, sin servidores ni cuentas.

## Cómo se usa

1. **Lista**: escribí lo que necesitás (`2 leche`, `yerba`). El autocompletado prioriza lo que más comprás.
   - 🔍 abre la búsqueda de ese producto en la web del súper elegido arriba.
   - Podés anotar el precio unitario de cada producto mientras armás el carrito.
   - **Copiar / Compartir** manda la lista ordenada por categoría (WhatsApp, notas, etc.).
   - **Terminar compra** registra lo tildado (o todo, si no tildaste nada) como comprado.
2. **Pedido**: pegá el detalle del mail de confirmación del súper. Detecta producto, cantidad y precio;
   revisás, corregís y lo registrás con la fecha real. Es la forma más rápida de cargar historial.
3. **Productos**: lo que aprendió de cada producto. Tocá uno para renombrarlo, cambiar la categoría
   o **unirlo** con otro (ej. "Coca 2.25" y "Coca Cola 2,25L" son lo mismo).
4. **Ajustes**: supermercados y su URL de búsqueda, sensibilidad de sugerencias, respaldo (exportar/importar).

## Qué aprende con el uso

| Señal | Qué hace con eso |
|---|---|
| Fechas de compra de cada producto | Calcula cada cuánto lo comprás (los últimos intervalos pesan más) y te lo sugiere cuando se acerca la fecha: *"Te puede estar faltando"*. |
| Tocar **"No ahora"** en una sugerencia | Asume que te dura más: estira el intervalo de ese producto y lo pospone. |
| Comprar algo que había sido sugerido | Refuerza el intervalo aprendido. |
| Cantidades | La próxima vez propone tu cantidad habitual (mediana). |
| Precios por súper | Estima el total, avisa si en otro súper estaba más barato y si subió más de 10%. |
| Productos que van juntos | *"Solés llevar también"*: si agregás fideos y casi siempre llevás salsa, te la recuerda. |
| Correcciones de categoría | Aprende las palabras: si ponés "Tofu firme" en Congelados, "Tofu ahumado" también va ahí. |
| Renombrar / unir productos | Recuerda los nombres viejos como alias, así un pedido pegado los reconoce. |

## Correrlo

No necesita build. Cualquier servidor estático sirve:

```bash
cd compras-super
npm start          # python3 -m http.server 8080 → http://localhost:8080
npm test           # tests del motor de aprendizaje (Node 18+)
```

Para usarlo desde el celular, la forma más simple es publicar la carpeta con **GitHub Pages**
(Settings → Pages) o cualquier hosting estático, abrirla en el teléfono y "Agregar a pantalla de inicio".

## Estructura

- `engine.js` — motor de aprendizaje, sin DOM (testeable con Node).
- `app.js` — interfaz.
- `index.html`, `styles.css` — vista (modo claro y oscuro).
- `sw.js`, `manifest.webmanifest`, `icon.svg` — PWA / offline.
- `tests/engine.test.js` — tests.

## Datos

Se guardan en `localStorage` del navegador. Si borrás los datos del sitio se pierden: usá
**Ajustes → Exportar respaldo** de vez en cuando. El mismo archivo sirve para pasar todo a otro dispositivo.
