# Agente de Marketing para Facebook e Instagram

Agente con IA (Claude) que hace de estratega de marketing digital para tu producto. Puede:

- **Analizar** tu página de Facebook, tu cuenta de Instagram y el rendimiento de tus anuncios (alcance, CTR, CPC, ROAS…).
- **Construir tu ADN de marca** (como Pomelli): lee tu sitio o tienda y define tono, colores, logo y estilo visual.
- **Crear contenido con IA**: imágenes del producto real en escenas nuevas (lifestyle, estudio, ofertas, fechas especiales) en todos los formatos, y **clips de video con IA** que une en Reels con música y CTA.
- **Redactar**: copies, calendarios de publicaciones y guiones; también arma Reels con tus fotos y texto superpuesto.
- **Publicar** en Facebook (posts, fotos, videos, publicaciones programadas) e Instagram (fotos, carruseles, Reels, historias).
- **Responder comentarios** de Instagram.
- **Crear campañas publicitarias completas** (campaña, conjunto de anuncios con segmentación y anuncios con imagen o video), medirlas y optimizarlas.
- **Recordar** lo aprendido entre sesiones (`memoria_marketing.md`).

## Seguridad: tú tienes el control

| Protección | Cómo funciona |
|---|---|
| **API oficial de Meta** | No usa tu usuario ni tu contraseña: se conecta con un token de la API oficial, que puedes revocar cuando quieras. |
| **El token no sale de tu PC** | Las herramientas de Meta se ejecutan en tu computadora. Claude solo ve los resultados, nunca el token. |
| **Aprobación manual** | Publicar, responder comentarios, **activar anuncios** y cambiar presupuestos siempre te piden confirmación (`s/n`). |
| **Anuncios en pausa** | Todo anuncio se crea en PAUSA. No se gasta nada hasta que apruebes activarlo. |
| **Tope de presupuesto** | `PRESUPUESTO_DIARIO_MAXIMO` bloquea cualquier presupuesto diario mayor. |
| **Modo prueba** | Con `MODO_PRUEBA=true` (valor por defecto) todo se simula: ideal para probar. |
| **Registro** | Cada acción queda registrada en `registro_acciones.jsonl`. |
| **Tope de contenido IA** | `LIMITE_IMAGENES_SESION` limita las imágenes por sesión; cada video con IA pide aprobación. |
| **Tope de gasto en IA** | `PRESUPUESTO_SESION_CLAUDE_USD` limita lo que cuesta cada sesión de Claude. |

## Cómo funciona

```
 Tú (terminal) ──► agente_marketing (tu PC) ──► Claude Managed Agents (Anthropic)
                         │   ▲                          │  decide qué hacer
                         │   └──── pide herramienta ◄───┘
                         ▼
               Graph API / Marketing API de Meta (con tu token, solo desde tu PC)
               Google Gemini: Nano Banana (imágenes) y Omni Flash (video)
               ffmpeg (edición de videos)
```

El "cerebro" del agente corre en **Claude Managed Agents** (Anthropic aloja el ciclo del agente). Es un servicio en *beta*: se cobra por tokens y por tiempo de sesión, y el historial de las sesiones se conserva en tu cuenta de Anthropic hasta que lo borres.

## Instalación

Requisitos: Python 3.10+ y [ffmpeg](https://ffmpeg.org/download.html) (para videos).

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env               # luego complétalo
cp producto.example.md producto.md # describe tu producto
```

### 1. Clave de Claude
Crea una clave en <https://platform.claude.com> y ponla en `ANTHROPIC_API_KEY`.

### 2. Conectar Meta (una sola vez)
1. Tu **cuenta de Instagram debe ser profesional** (empresa o creador) y estar **vinculada a tu página de Facebook**.
2. En [Meta Business Suite](https://business.facebook.com) → *Configuración del negocio*: asegúrate de tener la página, la cuenta de Instagram y la cuenta publicitaria dentro del portafolio.
3. Crea una app en [developers.facebook.com](https://developers.facebook.com/apps) (tipo *Business*) y agrega los productos **Marketing API** e **Instagram Graph API**.
4. En *Configuración del negocio → Usuarios del sistema*, crea un usuario del sistema (admin), **asígnale la página, la cuenta de Instagram y la cuenta publicitaria** y genera un token con estos permisos:
   `pages_show_list, pages_read_engagement, pages_manage_posts, pages_manage_engagement, read_insights, instagram_basic, instagram_content_publish, instagram_manage_insights, instagram_manage_comments, ads_management, ads_read, business_management`
5. Copia en `.env`:
   - `META_ACCESS_TOKEN`: el token generado.
   - `META_PAGE_ID`: ID de la página (Página → Información → Transparencia, o en Business Suite).
   - `META_INSTAGRAM_ID`: ID de la cuenta de Instagram empresarial. Puedes obtenerlo con
     `curl "https://graph.facebook.com/v24.0/<PAGE_ID>?fields=instagram_business_account&access_token=<TOKEN>"`
   - `META_AD_ACCOUNT_ID`: ID de la cuenta publicitaria (Administrador de anuncios).
   - `META_PIXEL_ID` (opcional): para optimizar campañas por compras.

### 3. Creación de contenido con IA (Google Gemini)
1. Entra a <https://aistudio.google.com/apikey> con tu cuenta de Google y crea una API key.
2. Activa la facturación en ese proyecto: la generación de imágenes y video no tiene nivel gratuito.
3. Ponla en `GEMINI_API_KEY` en `.env`.

Costos aproximados (Google, noviembre 2026): imagen Nano Banana 2.1 ≈ 0,03-0,05 USD; Nano Banana Pro ≈ 0,13 USD; video Omni Flash ≈ 0,07 USD/segundo en 720p (un clip de 8 s ≈ 0,60 USD).

> **¿Por qué no Pomelli directamente?** Pomelli (Google Labs) no tiene API: solo se usa desde su web, así que ningún agente puede manejarlo. Este agente usa los mismos modelos de Google en los que se basa Pomelli (Nano Banana y Gemini) y replica su flujo: ADN de marca → campañas → imágenes y videos. Igual puedes usar Pomelli a mano y poner lo que generes en `media/` para que el agente lo publique o lo use en anuncios.

### 4. Crear el agente (una sola vez)
```bash
python -m agente_marketing.configurar
```
Crea el agente y su entorno en Anthropic y guarda los IDs en `.agent_ids.json`. Si cambias el prompt o las herramientas, vuelve a ejecutarlo: actualiza el mismo agente (nueva versión).

## Uso

1. Pon fotos, videos y música (con derechos de uso) del producto en `media/`.
2. Inicia el chat:
   ```bash
   python -m agente_marketing
   ```
3. Pídele cosas como:
   - *"Analiza cómo vienen mis publicaciones y anuncios y dime qué mejorar."*
   - *"Arma un calendario de contenido para las próximas 2 semanas y guárdalo."*
   - *"Analiza mi tienda https://mitienda.com y arma el ADN de marca."*
   - *"Crea 6 imágenes para el feed con el producto en escenas de verano, en formato 4:5."*
   - *"Haz un Reel de 15 segundos con clips de IA del producto y publícalo con un buen copy."*
   - *"Crea una campaña de ventas para Argentina, mujeres 25-45, con 10 USD/día y 3 variantes de anuncio."*
   - *"Responde los comentarios de mi último post."*

Otras opciones:
```bash
python -m agente_marketing --continuar                  # retoma la última sesión
python -m agente_marketing --tarea "Informe semanal de anuncios"   # una tarea y termina
```

Cuando hayas probado todo en modo simulado, cambia `MODO_PRUEBA=false` en `.env` para operar de verdad.

### Investigación web (opcional)
Con `HABILITAR_INVESTIGACION_WEB=true` el agente puede buscar en internet (competencia, precios, tendencias). Para eso su sandbox en Anthropic necesita red sin restricciones; ahí no hay ningún token ni archivo tuyo. Después de cambiarlo, ejecuta de nuevo `python -m agente_marketing.configurar`.

## Estructura

```
agente_marketing/
  __main__.py     chat en terminal, aprobaciones y ejecución de herramientas
  configurar.py   crea/actualiza el agente en Claude Managed Agents
  prompts.py      instrucciones del estratega de marketing
  tools.py        herramientas (definiciones, aprobaciones, topes, registro)
  meta_api.py     cliente de la Graph API / Marketing API de Meta
  creativos.py    imágenes y videos con IA (Google Gemini) y ADN de marca
  media.py        creación y edición de videos con ffmpeg
media/            tus fotos, videos y música
salidas/          videos y documentos generados
```

## Notas y límites

- **Instagram** necesita URLs públicas para las imágenes: el agente sube la foto a tu página como foto *no publicada* para obtener la URL. Los videos locales se suben directamente.
- Las publicaciones programadas en Facebook deben estar entre 10 minutos y 30 días en el futuro.
- Meta cambia sus métricas y versiones de API con frecuencia. Si alguna métrica deja de existir, el agente recibe el error y prueba alternativas; puedes cambiar `META_GRAPH_VERSION` en `.env`.
- Los anuncios pasan por la revisión de Meta antes de mostrarse.
- Las imágenes y videos con IA llevan la marca de agua invisible SynthID de Google, y Meta puede etiquetarlos como "Información de IA". Para que lo que se muestra sea fiel al producto, el agente parte siempre de fotos reales.
- Revisa cada imagen o video en `salidas/` antes de aprobar la publicación.
- Usa solo música con derechos de uso (por ejemplo, la biblioteca de audio de YouTube o Pixabay Music).
