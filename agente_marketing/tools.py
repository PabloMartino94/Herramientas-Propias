"""Herramientas personalizadas del agente.

Se ejecutan en TU computadora (no en el sandbox de Anthropic), así el token de Meta
nunca sale de aquí. Las acciones que publican o gastan dinero piden tu aprobación.
"""
from __future__ import annotations

import json
import re
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from .config import Config
from .creativos import Creativos
from .media import EXT_AUDIO, EXT_IMAGEN, EXT_VIDEO, crear_video_promocional, nombre_salida, unir_videos
from .meta_api import MetaClient


def _obj(props: dict, requeridos: list[str] | None = None) -> dict:
    return {"type": "object", "properties": props, "required": requeridos or []}


S = {"type": "string"}
CTA = {"type": "string", "enum": ["SHOP_NOW", "LEARN_MORE", "BUY_NOW", "ORDER_NOW", "SIGN_UP", "CONTACT_US",
                                  "SEND_WHATSAPP_MESSAGE", "MESSAGE_PAGE", "GET_OFFER", "SUBSCRIBE"]}

# ---------------------------------------------------------------- definiciones
DEFINICIONES: list[dict] = [
    {"name": "estado_cuentas",
     "description": "Verifica la conexión con Meta: token, página de Facebook, cuenta de Instagram y cuenta "
                    "publicitaria (moneda, estado, gasto). Úsala al empezar.",
     "input_schema": _obj({})},
    {"name": "listar_archivos_media",
     "description": "Lista las fotos, videos y audios del producto disponibles en la carpeta media/ y los "
                    "videos generados en salidas/. Usa estos nombres de archivo en las demás herramientas.",
     "input_schema": _obj({})},
    {"name": "leer_memoria",
     "description": "Lee la memoria de marketing: brief del producto, aprendizajes, qué funcionó, calendario, "
                    "IDs de campañas creadas en sesiones anteriores.",
     "input_schema": _obj({})},
    {"name": "guardar_memoria",
     "description": "Agrega una nota a la memoria de marketing para futuras sesiones (aprendizajes, resultados, "
                    "decisiones, IDs creados). Escribe notas breves y concretas.",
     "input_schema": _obj({"nota": S}, ["nota"])},
    {"name": "guardar_documento",
     "description": "Guarda un entregable en salidas/ (calendario de contenido, guiones de video, copies, "
                    "plan de campaña, informe). Formato Markdown.",
     "input_schema": _obj({"nombre_archivo": {"type": "string", "description": "ej. calendario_diciembre.md"},
                           "contenido": S}, ["nombre_archivo", "contenido"])},
    {"name": "crear_video_promocional",
     "description": "Crea un video promocional MP4 (Reel/anuncio) a partir de imágenes del producto, con zoom "
                    "suave, texto superpuesto por escena y música opcional. Devuelve el nombre del archivo en "
                    "salidas/ para publicarlo después.",
     "input_schema": _obj({
         "imagenes": {"type": "array", "items": S, "description": "Archivos de media/ en orden (3 a 8 ideal)"},
         "textos": {"type": "array", "items": S,
                    "description": "Texto corto por escena (gancho, beneficio, prueba, oferta, CTA). Máx ~6 palabras"},
         "segundos_por_imagen": {"type": "number", "description": "Por defecto 2.5"},
         "formato": {"type": "string", "enum": ["vertical", "cuadrado", "horizontal"]},
         "musica": {"type": "string", "description": "Archivo de audio en media/ (opcional, con derechos de uso)"},
     }, ["imagenes", "textos"])},
    {"name": "analizar_sitio_web",
     "description": "Lee el sitio web o tienda de la marca y devuelve textos, encabezados, colores frecuentes, logo "
                    "e imágenes. Úsalo para construir el ADN de marca (como Pomelli) y luego guárdalo con "
                    "guardar_adn_marca.",
     "input_schema": _obj({"url": S}, ["url"])},
    {"name": "guardar_adn_marca",
     "description": "Guarda (reemplaza) el ADN de marca en marca.md: propuesta de valor, público, tono de voz, "
                    "palabras a usar y a evitar, paleta de colores (hex), tipografías, estilo fotográfico, logo y "
                    "reglas visuales. Todo contenido nuevo debe respetarlo.",
     "input_schema": _obj({"contenido": {"type": "string", "description": "Markdown"}}, ["contenido"])},
    {"name": "descargar_imagen",
     "description": "Descarga una imagen desde una URL (p. ej. fotos de producto o el logo del sitio) a media/ "
                    "para usarla como referencia o en publicaciones.",
     "input_schema": _obj({"url": S, "nombre": {"type": "string", "description": "Nombre sin extensión"}}, ["url"])},
    {"name": "generar_imagen_ia",
     "description": "Crea una imagen con IA (Nano Banana de Google). Con 'referencias' (fotos reales del producto y/o "
                    "logo en media/) la IA coloca EL producto real en escenas nuevas: lifestyle, fondos de estudio, "
                    "estacionales, flat lay, piezas con oferta. Escribe la instrucción en detalle: escena, luz, "
                    "encuadre, estilo, colores de marca y, si lleva texto, el texto exacto entre comillas. "
                    "calidad: 'rapido' (por defecto), 'pro' (texto legible y piezas premium, más cara), 'economico'. "
                    "Formatos: 4:5 feed, 9:16 historias/Reels, 1:1 carrusel/anuncios. Guarda en salidas/.",
     "input_schema": _obj({"instruccion": S,
                           "referencias": {"type": "array", "items": S, "description": "Archivos de media/ (máx. 6)"},
                           "formato": {"type": "string", "enum": ["4:5", "1:1", "9:16", "16:9", "3:4", "4:3"]},
                           "calidad": {"type": "string", "enum": ["rapido", "pro", "economico"]},
                           "nombre": {"type": "string", "description": "Nombre corto del archivo"}},
                          ["instruccion"])},
    {"name": "generar_video_ia",
     "description": "Crea un clip de video con IA (Gemini Omni Flash), de 3 a 15 s, con audio. Ideal: partir de una "
                    "foto del producto (imagen_inicial) y describir el movimiento de cámara y la acción. Para un Reel "
                    "más largo, genera 2-3 clips y únelos con unir_videos. Cuesta ~0,07-0,10 USD por segundo: "
                    "REQUIERE APROBACIÓN.",
     "input_schema": _obj({"instruccion": S,
                           "imagen_inicial": {"type": "string", "description": "Archivo en media/ o salidas/"},
                           "formato": {"type": "string", "enum": ["9:16", "16:9"]},
                           "segundos": {"type": "integer", "description": "3 a 15 (por defecto 8)"},
                           "resolucion": {"type": "string", "enum": ["720p", "1080p"]},
                           "nombre": S},
                          ["instruccion"])},
    {"name": "unir_videos",
     "description": "Une clips (IA o propios) en un solo video vertical/cuadrado, con música de fondo opcional y "
                    "un texto de cierre (oferta/CTA) en los últimos 3 segundos. Guarda en salidas/.",
     "input_schema": _obj({"videos": {"type": "array", "items": S},
                           "formato": {"type": "string", "enum": ["vertical", "cuadrado", "horizontal"]},
                           "musica": S, "texto_final": S,
                           "volumen_original": {"type": "number", "description": "0 a 1; 0 silencia el audio de los clips"}},
                          ["videos"])},
    {"name": "publicaciones_recientes",
     "description": "Últimas publicaciones de Facebook o Instagram con likes, comentarios y enlaces.",
     "input_schema": _obj({"red": {"type": "string", "enum": ["facebook", "instagram"]},
                           "limite": {"type": "integer"}}, ["red"])},
    {"name": "metricas_organicas",
     "description": "Insights orgánicos de la página, la cuenta de Instagram o una publicación concreta. "
                    "Instagram cuenta: metricas='reach,views,accounts_engaged,total_interactions,follows_and_unfollows', "
                    "tipo_metrica='total_value'. Publicación IG: 'reach,views,likes,comments,shares,saved'. "
                    "Página FB: 'page_impressions_unique,page_post_engagements,page_follows'. Si una métrica fue "
                    "retirada por Meta, el error lo indicará: prueba otras.",
     "input_schema": _obj({"objeto": {"type": "string", "description": "'pagina', 'instagram' o un ID de publicación"},
                           "metricas": S, "periodo": {"type": "string", "enum": ["day", "week", "days_28", "lifetime"]},
                           "desde": {"type": "string", "description": "AAAA-MM-DD"},
                           "hasta": {"type": "string", "description": "AAAA-MM-DD"},
                           "tipo_metrica": {"type": "string", "enum": ["total_value", "time_series"]}},
                          ["objeto", "metricas"])},
    {"name": "metricas_anuncios",
     "description": "Rendimiento de anuncios: gasto, alcance, frecuencia, CTR, CPC, CPM, acciones (compras, "
                    "mensajes, clics) y ROAS.",
     "input_schema": _obj({"nivel": {"type": "string", "enum": ["account", "campaign", "adset", "ad"]},
                           "rango": {"type": "string", "enum": ["today", "yesterday", "last_3d", "last_7d",
                                                                "last_14d", "last_30d", "this_month", "maximum"]},
                           "objeto_id": {"type": "string", "description": "Opcional: campaña/conjunto/anuncio"}})},
    {"name": "listar_campanas", "description": "Lista las campañas de la cuenta publicitaria con su estado y presupuesto.",
     "input_schema": _obj({})},
    {"name": "buscar_intereses",
     "description": "Busca intereses de segmentación de Meta (devuelve id y name para usar en crear_conjunto_anuncios).",
     "input_schema": _obj({"consulta": S}, ["consulta"])},
    {"name": "leer_comentarios_instagram", "description": "Lee comentarios (y respuestas) de una publicación de Instagram.",
     "input_schema": _obj({"media_id": S}, ["media_id"])},
    {"name": "consultar_graph_api",
     "description": "Consulta de SOLO LECTURA (GET) a cualquier endpoint de la Graph API cuando ninguna otra "
                    "herramienta sirve. ej. ruta='act_123/adsets', parametros={'fields':'name,status'}.",
     "input_schema": _obj({"ruta": S, "parametros": {"type": "object"}}, ["ruta"])},

    # ------------------------------------------------ acciones (requieren aprobación)
    {"name": "publicar_facebook",
     "description": "Publica en la página de Facebook (texto, enlace o imagen). Puede programarse. REQUIERE APROBACIÓN.",
     "input_schema": _obj({"mensaje": S, "link": S, "imagen": {"type": "string", "description": "Archivo o URL"},
                           "programar_para": {"type": "string",
                                              "description": "Fecha ISO local, ej. 2026-12-01T19:00 (10 min a 30 días)"}},
                          ["mensaje"])},
    {"name": "publicar_facebook_video", "description": "Sube un video a la página de Facebook. REQUIERE APROBACIÓN.",
     "input_schema": _obj({"video": S, "titulo": S, "descripcion": S}, ["video", "titulo", "descripcion"])},
    {"name": "publicar_instagram_imagen",
     "description": "Publica una imagen en el feed de Instagram, o como historia si historia=true. REQUIERE APROBACIÓN.",
     "input_schema": _obj({"imagen": S, "caption": S, "historia": {"type": "boolean"}}, ["imagen", "caption"])},
    {"name": "publicar_instagram_carrusel", "description": "Publica un carrusel (2 a 10 imágenes). REQUIERE APROBACIÓN.",
     "input_schema": _obj({"imagenes": {"type": "array", "items": S}, "caption": S}, ["imagenes", "caption"])},
    {"name": "publicar_instagram_video",
     "description": "Publica un Reel (o historia de video). Video MP4 vertical 9:16, 3 a 90 s. REQUIERE APROBACIÓN.",
     "input_schema": _obj({"video": S, "caption": S, "historia": {"type": "boolean"},
                           "portada_ms": {"type": "integer", "description": "Milisegundo a usar como portada"}},
                          ["video", "caption"])},
    {"name": "responder_comentario_instagram", "description": "Responde un comentario de Instagram. REQUIERE APROBACIÓN.",
     "input_schema": _obj({"comentario_id": S, "mensaje": S}, ["comentario_id", "mensaje"])},
    {"name": "crear_campana",
     "description": "Crea una campaña publicitaria (siempre en PAUSA, no gasta). Si das presupuesto_diario, se usa "
                    "presupuesto a nivel campaña; si no, defínelo en cada conjunto.",
     "input_schema": _obj({"nombre": S,
                           "objetivo": {"type": "string", "enum": ["OUTCOME_SALES", "OUTCOME_TRAFFIC",
                                                                   "OUTCOME_ENGAGEMENT", "OUTCOME_LEADS",
                                                                   "OUTCOME_AWARENESS"]},
                           "presupuesto_diario": {"type": "number", "description": "En la moneda de la cuenta"}},
                          ["nombre", "objetivo"])},
    {"name": "crear_conjunto_anuncios",
     "description": "Crea un conjunto de anuncios (en PAUSA) con público y presupuesto. Ubicaciones automáticas.",
     "input_schema": _obj({
         "campana_id": S, "nombre": S,
         "objetivo_optimizacion": {"type": "string", "enum": ["OFFSITE_CONVERSIONS", "LINK_CLICKS",
                                                              "LANDING_PAGE_VIEWS", "REACH", "IMPRESSIONS",
                                                              "POST_ENGAGEMENT", "CONVERSATIONS", "THRUPLAY"]},
         "presupuesto_diario": {"type": "number", "description": "Omitir si la campaña tiene presupuesto"},
         "paises": {"type": "array", "items": S, "description": "Códigos ISO, ej. ['AR','UY']"},
         "ciudades": {"type": "array", "items": {"type": "object"},
                      "description": "Opcional: [{'key':'<id ciudad>','radius':20,'distance_unit':'kilometer'}]"},
         "edad_min": {"type": "integer"}, "edad_max": {"type": "integer"},
         "generos": {"type": "array", "items": {"type": "integer"}, "description": "1=hombres, 2=mujeres; vacío=todos"},
         "intereses": {"type": "array", "items": {"type": "object"}, "description": "[{'id':'...','name':'...'}]"},
         "advantage_audience": {"type": "boolean", "description": "Dejar que Meta amplíe el público (recomendado)"},
         "evento_conversion": {"type": "string", "description": "PURCHASE, ADD_TO_CART, LEAD... (con píxel)"},
         "inicio": S, "fin": S,
     }, ["campana_id", "nombre", "objetivo_optimizacion", "paises"])},
    {"name": "crear_anuncio",
     "description": "Crea un anuncio (en PAUSA) con imagen o video, texto, título, enlace y botón. Se muestra en "
                    "Facebook e Instagram.",
     "input_schema": _obj({"conjunto_id": S, "nombre": S, "texto_principal": S, "titulo": S, "descripcion": S,
                           "link": {"type": "string", "description": "Página de destino (tienda, WhatsApp, landing)"},
                           "llamada_accion": CTA, "imagen": S, "video": S,
                           "miniatura": {"type": "string", "description": "Imagen de portada si es video"}},
                          ["conjunto_id", "nombre", "texto_principal", "titulo", "link", "llamada_accion"])},
    {"name": "cambiar_estado_anuncio",
     "description": "Activa (ACTIVE, empieza a gastar: REQUIERE APROBACIÓN) o pausa (PAUSED) una campaña, "
                    "conjunto o anuncio.",
     "input_schema": _obj({"objeto_id": S, "estado": {"type": "string", "enum": ["ACTIVE", "PAUSED"]}},
                          ["objeto_id", "estado"])},
    {"name": "cambiar_presupuesto",
     "description": "Cambia el presupuesto diario de una campaña o conjunto. REQUIERE APROBACIÓN.",
     "input_schema": _obj({"objeto_id": S, "presupuesto_diario": {"type": "number"}},
                          ["objeto_id", "presupuesto_diario"])},
]

LECTURA = {"estado_cuentas", "listar_archivos_media", "leer_memoria", "publicaciones_recientes",
           "metricas_organicas", "metricas_anuncios", "listar_campanas", "buscar_intereses",
           "leer_comentarios_instagram", "consultar_graph_api"}
LOCALES = {"guardar_memoria", "guardar_documento", "crear_video_promocional", "analizar_sitio_web",
           "guardar_adn_marca", "descargar_imagen", "generar_imagen_ia", "generar_video_ia", "unir_videos"}
SIEMPRE_APROBAR = {"publicar_facebook", "publicar_facebook_video", "publicar_instagram_imagen",
                   "publicar_instagram_carrusel", "publicar_instagram_video", "responder_comentario_instagram",
                   "cambiar_presupuesto", "generar_video_ia"}


def necesita_aprobacion(nombre: str, entrada: dict) -> bool:
    if nombre in SIEMPRE_APROBAR:
        return True
    return nombre == "cambiar_estado_anuncio" and entrada.get("estado") == "ACTIVE"


class Herramientas:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.meta = MetaClient(cfg)
        self.creativos = Creativos(cfg)
        self.imagenes_generadas = 0
        self._mapa: dict[str, Callable[[dict], Any]] = {
            n: getattr(self, n) for n in (d["name"] for d in DEFINICIONES)}

    # ---------------------------------------------------------------- ejecutar
    def ejecutar(self, nombre: str, entrada: dict) -> Any:
        if nombre not in self._mapa:
            raise ValueError(f"Herramienta desconocida: {nombre}")
        escritura = nombre not in LECTURA and nombre not in LOCALES
        self._validar_presupuesto(entrada)
        if escritura and self.cfg.modo_prueba:
            resultado: Any = {"simulado": True, "mensaje": "MODO_PRUEBA activo: no se envió nada a Meta.",
                              "id": f"prueba_{int(time.time())}", "entrada": entrada}
        else:
            resultado = self._mapa[nombre](entrada)
        if escritura:
            self._registrar(nombre, entrada, resultado)
        return resultado

    def _validar_presupuesto(self, entrada: dict) -> None:
        p = entrada.get("presupuesto_diario")
        if p is not None and float(p) > self.cfg.presupuesto_diario_maximo:
            raise ValueError(f"Presupuesto diario {p} supera el máximo permitido "
                             f"({self.cfg.presupuesto_diario_maximo}). Ajusta PRESUPUESTO_DIARIO_MAXIMO en .env "
                             f"si realmente quieres más.")

    def _registrar(self, nombre: str, entrada: dict, resultado: Any) -> None:
        linea = {"fecha": datetime.now().isoformat(timespec="seconds"), "accion": nombre,
                 "modo_prueba": self.cfg.modo_prueba, "entrada": entrada, "resultado": resultado}
        with self.cfg.archivo_registro.open("a", encoding="utf-8") as f:
            f.write(json.dumps(linea, ensure_ascii=False, default=str) + "\n")

    # ---------------------------------------------------------------- lectura
    def estado_cuentas(self, _: dict):
        return self.meta.estado_cuentas()

    def listar_archivos_media(self, _: dict):
        def listar(carpeta: Path):
            return sorted(p.name for p in carpeta.iterdir()
                          if p.suffix.lower() in EXT_IMAGEN | EXT_VIDEO | EXT_AUDIO)
        return {"media": listar(self.cfg.carpeta_media), "salidas": listar(self.cfg.carpeta_salidas)}

    def leer_memoria(self, _: dict):
        f, m = self.cfg.archivo_memoria, self.cfg.archivo_marca
        memoria = f.read_text(encoding="utf-8") if f.exists() else "(memoria vacía)"
        marca = m.read_text(encoding="utf-8") if m.exists() else "(sin ADN de marca: créalo con analizar_sitio_web)"
        return f"# ADN de marca\n{marca}\n\n# Memoria\n{memoria}"

    def publicaciones_recientes(self, e: dict):
        return self.meta.publicaciones_recientes(e["red"], int(e.get("limite") or 10))

    def metricas_organicas(self, e: dict):
        objeto = {"pagina": self.cfg.page_id, "instagram": self.cfg.instagram_id}.get(e["objeto"], e["objeto"])
        return self.meta.insights(objeto, e["metricas"], e.get("periodo") or "day", e.get("desde"),
                                  e.get("hasta"), e.get("tipo_metrica"))

    def metricas_anuncios(self, e: dict):
        return self.meta.insights_anuncios(e.get("nivel") or "campaign", e.get("rango") or "last_7d",
                                           e.get("objeto_id"))

    def listar_campanas(self, _: dict):
        return self.meta.listar_campanas()

    def buscar_intereses(self, e: dict):
        return self.meta.buscar_intereses(e["consulta"])

    def leer_comentarios_instagram(self, e: dict):
        return self.meta.ig_comentarios(e["media_id"])

    def consultar_graph_api(self, e: dict):
        ruta = e["ruta"].lstrip("/")
        if "access_token" in json.dumps(e.get("parametros") or {}):
            raise ValueError("No se permite pedir tokens")
        return self.meta.get(ruta, **(e.get("parametros") or {}))

    # ---------------------------------------------------------------- locales
    def guardar_memoria(self, e: dict):
        with self.cfg.archivo_memoria.open("a", encoding="utf-8") as f:
            f.write(f"\n- [{datetime.now():%Y-%m-%d}] {e['nota'].strip()}\n")
        return "Nota guardada"

    def guardar_documento(self, e: dict):
        nombre = Path(e["nombre_archivo"]).name or "documento.md"
        ruta = self.cfg.carpeta_salidas / nombre
        ruta.write_text(e["contenido"], encoding="utf-8")
        return f"Guardado en salidas/{nombre}"

    def crear_video_promocional(self, e: dict):
        imagenes = [self.meta._ruta_media(i) for i in e["imagenes"]]
        musica = self.meta._ruta_media(e["musica"]) if e.get("musica") else None
        salida = nombre_salida(self.cfg.carpeta_salidas, "video", ".mp4")
        crear_video_promocional(imagenes, e.get("textos") or [], salida,
                                segundos_por_imagen=float(e.get("segundos_por_imagen") or 2.5),
                                formato=e.get("formato") or "vertical", musica=musica)
        return {"archivo": salida.name, "ubicacion": f"salidas/{salida.name}"}

    # ---------------------------------------------------------------- creativos IA
    def analizar_sitio_web(self, e: dict):
        return self.creativos.analizar_sitio(e["url"])

    def guardar_adn_marca(self, e: dict):
        self.cfg.archivo_marca.write_text(e["contenido"], encoding="utf-8")
        return "ADN de marca guardado en marca.md"

    def descargar_imagen(self, e: dict):
        ruta = self.creativos.descargar_imagen(e["url"], self.cfg.carpeta_media, e.get("nombre"))
        return {"archivo": ruta.name, "ubicacion": f"media/{ruta.name}"}

    def generar_imagen_ia(self, e: dict):
        if self.imagenes_generadas >= self.cfg.limite_imagenes_sesion:
            raise ValueError(f"Se alcanzó el límite de {self.cfg.limite_imagenes_sesion} imágenes por sesión "
                             f"(LIMITE_IMAGENES_SESION).")
        refs = [self.meta._ruta_media(r) for r in (e.get("referencias") or [])[:6]]
        salida = nombre_salida(self.cfg.carpeta_salidas, _nombre(e.get("nombre"), "imagen"), ".png")
        self.creativos.generar_imagen(e["instruccion"], refs, e.get("formato") or "4:5",
                                      e.get("calidad") or "rapido", salida)
        self.imagenes_generadas += 1
        return {"archivo": salida.name, "ubicacion": f"salidas/{salida.name}",
                "nota": "Muéstrale el archivo al usuario antes de publicarlo."}

    def generar_video_ia(self, e: dict):
        inicial = self.meta._ruta_media(e["imagen_inicial"]) if e.get("imagen_inicial") else None
        salida = nombre_salida(self.cfg.carpeta_salidas, _nombre(e.get("nombre"), "clip"), ".mp4")
        self.creativos.generar_video(e["instruccion"], inicial, e.get("formato") or "9:16",
                                     int(e.get("segundos") or 8), e.get("resolucion") or "720p", salida)
        return {"archivo": salida.name, "ubicacion": f"salidas/{salida.name}"}

    def unir_videos(self, e: dict):
        videos = [self.meta._ruta_media(v) for v in e["videos"]]
        musica = self.meta._ruta_media(e["musica"]) if e.get("musica") else None
        salida = nombre_salida(self.cfg.carpeta_salidas, "reel", ".mp4")
        unir_videos(videos, salida, formato=e.get("formato") or "vertical", musica=musica,
                    texto_final=e.get("texto_final") or "",
                    volumen_original=float(e["volumen_original"]) if e.get("volumen_original") is not None else 1.0)
        return {"archivo": salida.name, "ubicacion": f"salidas/{salida.name}"}

    # ---------------------------------------------------------------- escritura
    def publicar_facebook(self, e: dict):
        programar = None
        if e.get("programar_para"):
            programar = int(datetime.fromisoformat(e["programar_para"]).timestamp())
        return self.meta.fb_publicar(e["mensaje"], e.get("link"), e.get("imagen"), programar)

    def publicar_facebook_video(self, e: dict):
        return self.meta.fb_video(e["video"], e["titulo"], e["descripcion"])

    def publicar_instagram_imagen(self, e: dict):
        return self.meta.ig_imagen(e["imagen"], e["caption"], bool(e.get("historia")))

    def publicar_instagram_carrusel(self, e: dict):
        return self.meta.ig_carrusel(e["imagenes"], e["caption"])

    def publicar_instagram_video(self, e: dict):
        return self.meta.ig_video(e["video"], e["caption"], bool(e.get("historia")), e.get("portada_ms"))

    def responder_comentario_instagram(self, e: dict):
        return self.meta.ig_responder(e["comentario_id"], e["mensaje"])

    def crear_campana(self, e: dict):
        return self.meta.crear_campana(e["nombre"], e["objetivo"], e.get("presupuesto_diario"))

    def crear_conjunto_anuncios(self, e: dict):
        geo: dict[str, Any] = {"countries": e["paises"]}
        if e.get("ciudades"):
            geo = {"cities": e["ciudades"]}
        seg: dict[str, Any] = {
            "geo_locations": geo,
            "age_min": int(e.get("edad_min") or 18),
            "age_max": int(e.get("edad_max") or 65),
            "targeting_automation": {"advantage_audience": 1 if e.get("advantage_audience", True) else 0},
        }
        if e.get("generos"):
            seg["genders"] = e["generos"]
        if e.get("intereses"):
            seg["flexible_spec"] = [{"interests": [{"id": str(i["id"]), "name": i.get("name", "")}
                                                   for i in e["intereses"]]}]
        return self.meta.crear_conjunto(e["campana_id"], e["nombre"], e["objetivo_optimizacion"], seg,
                                        e.get("presupuesto_diario"), e.get("inicio"), e.get("fin"),
                                        e.get("evento_conversion"))

    def crear_anuncio(self, e: dict):
        return self.meta.crear_anuncio(e["conjunto_id"], e["nombre"], e["texto_principal"], e["titulo"], e["link"],
                                       e["llamada_accion"], e.get("imagen"), e.get("video"), e.get("descripcion"),
                                       e.get("miniatura"))

    def cambiar_estado_anuncio(self, e: dict):
        return self.meta.cambiar_estado(e["objeto_id"], e["estado"])

    def cambiar_presupuesto(self, e: dict):
        return self.meta.cambiar_presupuesto(e["objeto_id"], float(e["presupuesto_diario"]))


def _nombre(nombre: str | None, defecto: str) -> str:
    limpio = re.sub(r"[^\w\-]+", "_", nombre or "").strip("_")[:40]
    return limpio or defecto
