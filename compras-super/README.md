# 🛒 Compras Super

Lista de supermercado para comprar online que **aprende de tus compras**. Es una app web
(PWA): funciona sin conexión, se instala en el celular ("Agregar a pantalla de inicio")
y guarda todo en el dispositivo, sin servidores ni cuentas.

## Cómo se usa

1. **Lista**: escribí lo que necesitás (`2 leche`, `yerba`), o varios de una vez (`leche, pan, 2 yerba`).
   El autocompletado prioriza lo que más comprás.
   - **Lo que compraste antes**: todo tu historial, primero lo que según tu ritmo ya toca. ＋ lo suma, ✕ lo
     descarta hasta tu próxima compra.
   - **Comparar**: busca tu lista en Vea, ModoMarket y Carrefour y te dice dónde conviene (ver abajo).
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

## Comparar precios

`scripts/compare-prices.js` consulta el buscador público de cada súper (tiendas VTEX: Vea, ModoMarket,
Carrefour y la mayoría de los súper argentinos online) y para cada producto:

- busca primero **el mismo artículo que ya compraste** (marca, tamaño y variante; descarta "sin alcohol",
  "light", etc.); si no está, el más barato de ese tipo y tamaño;
- ajusta packs (4 jabones con packs de 3 = 2 packs) y aplica promos por cantidad (2da al 70%, 3x2);
- no aplica descuentos con tarjeta ni envío; carne y verdura por kg dependen de la sucursal.

```bash
node scripts/compare-prices.js pedido.json > resultado.json
```

En la página publicada en claude.ai, el botón **Comparar** guarda la lista en la base de datos de la página
y dispara una tarea de Claude ("Compras Super: comparar precios") que corre este script y deja el resultado;
la página lo muestra solo, en 1–3 minutos. El navegador no puede consultar las webs de los súper directamente.

## Armar el carrito en la web del súper

Después de **Comparar**, cada súper tiene un botón **🛒 Carrito** (y "Armar carrito en …" para el más barato).
La app arma links `…/checkout/cart/add?sku=…&qty=…&seller=…&sc=…` con los productos que encontró: al abrirlos,
el carrito queda cargado en la web del súper y ahí iniciás sesión, revisás y pagás.

| Súper | Cómo funciona |
|---|---|
| ModoMarket | Un link con todo. |
| Carrefour | Un link por cantidad (todo lo ×1, todo lo ×2…): si en un link van cantidades distintas, la web las mezcla. Se abren en orden y se suman al mismo carrito. |
| Vea | Su web ignora ese link: la app muestra la lista con el link de cada producto para agregarlo a mano. |

Los productos por kg se cargan en el tamaño de porción de cada web (unitMultiplier), así que puede quedar un poco más o menos.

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
