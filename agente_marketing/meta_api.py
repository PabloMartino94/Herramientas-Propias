"""Cliente mínimo de la Graph API / Marketing API de Meta.

Usa la API oficial (no inicia sesión con usuario y contraseña). Necesita un token
de acceso con los permisos listados en .env.example.
"""
from __future__ import annotations

import json
import mimetypes
import time
from pathlib import Path
from typing import Any

import requests

from .config import Config


class MetaError(RuntimeError):
    pass


class MetaClient:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.base = f"https://graph.facebook.com/{cfg.graph_version}"
        self.base_video = f"https://graph-video.facebook.com/{cfg.graph_version}"
        self._page_token: str | None = None

    # ------------------------------------------------------------------ básico
    def _req(self, metodo: str, ruta: str, *, token: str | None = None, base: str | None = None,
             params: dict | None = None, data: dict | None = None, files: dict | None = None,
             timeout: int = 120) -> dict:
        if not self.cfg.meta_token:
            raise MetaError("Falta META_ACCESS_TOKEN en .env")
        url = ruta if ruta.startswith("http") else f"{base or self.base}/{ruta.lstrip('/')}"
        params = dict(params or {})
        params["access_token"] = token or self.cfg.meta_token
        # La Graph API espera objetos/listas serializados como JSON
        if data:
            data = {k: (json.dumps(v) if isinstance(v, (dict, list)) else v)
                    for k, v in data.items() if v is not None}
        resp = requests.request(metodo, url, params=params, data=data, files=files, timeout=timeout)
        try:
            cuerpo = resp.json()
        except ValueError:
            cuerpo = {"raw": resp.text}
        if resp.status_code >= 400 or (isinstance(cuerpo, dict) and "error" in cuerpo):
            err = cuerpo.get("error", cuerpo) if isinstance(cuerpo, dict) else cuerpo
            raise MetaError(f"Meta API {resp.status_code}: {json.dumps(err, ensure_ascii=False)}")
        return cuerpo

    def get(self, ruta: str, **params) -> dict:
        return self._req("GET", ruta, params=params)

    def page_token(self) -> str:
        """Token de página (necesario para publicar en la página)."""
        if self._page_token is None:
            self._requerir(self.cfg.page_id, "META_PAGE_ID")
            datos = self.get(self.cfg.page_id, fields="access_token")
            self._page_token = datos.get("access_token") or self.cfg.meta_token
        return self._page_token

    @staticmethod
    def _requerir(valor: str, nombre: str) -> None:
        if not valor:
            raise MetaError(f"Falta {nombre} en .env")

    # ------------------------------------------------------------- diagnóstico
    def estado_cuentas(self) -> dict:
        out: dict[str, Any] = {"modo_prueba": self.cfg.modo_prueba}
        try:
            out["token"] = self.get("me", fields="id,name")
        except MetaError as e:
            out["token_error"] = str(e)
        if self.cfg.page_id:
            try:
                out["pagina"] = self.get(self.cfg.page_id, fields="id,name,fan_count,followers_count,link,category")
            except MetaError as e:
                out["pagina_error"] = str(e)
        if self.cfg.instagram_id:
            try:
                out["instagram"] = self.get(self.cfg.instagram_id,
                                            fields="id,username,followers_count,media_count,biography")
            except MetaError as e:
                out["instagram_error"] = str(e)
        if self.cfg.ad_account:
            try:
                out["cuenta_publicitaria"] = self.get(
                    self.cfg.ad_account, fields="id,name,currency,account_status,amount_spent,spend_cap,timezone_name")
            except MetaError as e:
                out["cuenta_publicitaria_error"] = str(e)
        return out

    # ------------------------------------------------------- Facebook (página)
    def fb_publicar(self, mensaje: str, link: str | None = None, imagen: str | None = None,
                    programar_unix: int | None = None) -> dict:
        self._requerir(self.cfg.page_id, "META_PAGE_ID")
        token = self.page_token()
        programado = {"published": "false", "scheduled_publish_time": programar_unix} if programar_unix else {}
        if imagen:
            datos = {"caption": mensaje, **programado}
            if imagen.startswith("http"):
                datos["url"] = imagen
                return self._req("POST", f"{self.cfg.page_id}/photos", token=token, data=datos)
            ruta = self._ruta_media(imagen)
            with ruta.open("rb") as f:
                return self._req("POST", f"{self.cfg.page_id}/photos", token=token, data=datos,
                                 files={"source": (ruta.name, f, mimetypes.guess_type(ruta.name)[0])})
        return self._req("POST", f"{self.cfg.page_id}/feed", token=token,
                         data={"message": mensaje, "link": link, **programado})

    def fb_video(self, archivo: str, titulo: str, descripcion: str) -> dict:
        self._requerir(self.cfg.page_id, "META_PAGE_ID")
        ruta = self._ruta_media(archivo)
        with ruta.open("rb") as f:
            return self._req("POST", f"{self.cfg.page_id}/videos", token=self.page_token(), base=self.base_video,
                             data={"title": titulo, "description": descripcion},
                             files={"source": (ruta.name, f, "video/mp4")}, timeout=600)

    def url_publica_imagen(self, archivo: str) -> str:
        """Instagram solo acepta URLs públicas: sube la imagen a la página como foto
        NO publicada y devuelve la URL del CDN de Meta."""
        if archivo.startswith("http"):
            return archivo
        ruta = self._ruta_media(archivo)
        with ruta.open("rb") as f:
            foto = self._req("POST", f"{self.cfg.page_id}/photos", token=self.page_token(),
                             data={"published": "false", "temporary": "true"},
                             files={"source": (ruta.name, f, mimetypes.guess_type(ruta.name)[0])})
        info = self._req("GET", foto["id"], token=self.page_token(), params={"fields": "images"})
        return info["images"][0]["source"]

    # ---------------------------------------------------------------- Instagram
    def _ig_esperar(self, contenedor: str, maximo_seg: int = 600) -> None:
        inicio = time.time()
        while time.time() - inicio < maximo_seg:
            estado = self.get(contenedor, fields="status_code,status").get("status_code")
            if estado == "FINISHED":
                return
            if estado in {"ERROR", "EXPIRED"}:
                raise MetaError(f"Instagram no pudo procesar el contenido: {estado}")
            time.sleep(5)
        raise MetaError("Instagram tardó demasiado en procesar el contenido")

    def _ig_publicar_contenedor(self, contenedor: str) -> dict:
        self._ig_esperar(contenedor)
        pub = self._req("POST", f"{self.cfg.instagram_id}/media_publish", data={"creation_id": contenedor})
        try:
            pub["permalink"] = self.get(pub["id"], fields="permalink").get("permalink")
        except MetaError:
            pass
        return pub

    def ig_imagen(self, imagen: str, caption: str, historia: bool = False) -> dict:
        self._requerir(self.cfg.instagram_id, "META_INSTAGRAM_ID")
        datos = {"image_url": self.url_publica_imagen(imagen)}
        if historia:
            datos["media_type"] = "STORIES"
        else:
            datos["caption"] = caption
        c = self._req("POST", f"{self.cfg.instagram_id}/media", data=datos)
        return self._ig_publicar_contenedor(c["id"])

    def ig_carrusel(self, imagenes: list[str], caption: str) -> dict:
        self._requerir(self.cfg.instagram_id, "META_INSTAGRAM_ID")
        hijos = []
        for img in imagenes[:10]:
            h = self._req("POST", f"{self.cfg.instagram_id}/media",
                          data={"image_url": self.url_publica_imagen(img), "is_carousel_item": "true"})
            hijos.append(h["id"])
        for h in hijos:
            self._ig_esperar(h)
        c = self._req("POST", f"{self.cfg.instagram_id}/media",
                      data={"media_type": "CAROUSEL", "children": ",".join(hijos), "caption": caption})
        return self._ig_publicar_contenedor(c["id"])

    def ig_video(self, video: str, caption: str, historia: bool = False, portada_ms: int | None = None) -> dict:
        """Publica un Reel (o historia de video). Acepta URL pública o archivo local
        (se sube con la subida reanudable de Meta)."""
        self._requerir(self.cfg.instagram_id, "META_INSTAGRAM_ID")
        datos: dict[str, Any] = {"media_type": "STORIES" if historia else "REELS"}
        if not historia:
            datos.update({"caption": caption, "share_to_feed": "true"})
        if portada_ms is not None:
            datos["thumb_offset"] = portada_ms
        if video.startswith("http"):
            datos["video_url"] = video
            c = self._req("POST", f"{self.cfg.instagram_id}/media", data=datos)
        else:
            ruta = self._ruta_media(video)
            datos["upload_type"] = "resumable"
            c = self._req("POST", f"{self.cfg.instagram_id}/media", data=datos)
            tam = ruta.stat().st_size
            with ruta.open("rb") as f:
                r = requests.post(c["uri"], data=f, timeout=900, headers={
                    "Authorization": f"OAuth {self.cfg.meta_token}", "offset": "0", "file_size": str(tam)})
            if r.status_code >= 400:
                raise MetaError(f"Fallo al subir el video a Instagram: {r.text}")
        return self._ig_publicar_contenedor(c["id"])

    def ig_comentarios(self, media_id: str) -> dict:
        return self.get(f"{media_id}/comments", fields="id,text,username,timestamp,replies{id,text,username}")

    def ig_responder(self, comentario_id: str, mensaje: str) -> dict:
        return self._req("POST", f"{comentario_id}/replies", data={"message": mensaje})

    # ----------------------------------------------------------------- métricas
    def publicaciones_recientes(self, red: str, limite: int = 10) -> dict:
        if red == "instagram":
            self._requerir(self.cfg.instagram_id, "META_INSTAGRAM_ID")
            return self.get(f"{self.cfg.instagram_id}/media", limit=limite,
                            fields="id,caption,media_type,permalink,timestamp,like_count,comments_count")
        self._requerir(self.cfg.page_id, "META_PAGE_ID")
        return self._req("GET", f"{self.cfg.page_id}/posts", token=self.page_token(), params={
            "limit": limite, "fields": "id,message,created_time,permalink_url,shares,"
                                       "reactions.summary(total_count),comments.summary(total_count)"})

    def insights(self, objeto_id: str, metricas: str, periodo: str = "day",
                 desde: str | None = None, hasta: str | None = None, tipo_metrica: str | None = None) -> dict:
        params = {"metric": metricas, "period": periodo, "since": desde, "until": hasta,
                  "metric_type": tipo_metrica}
        token = self.page_token() if objeto_id == self.cfg.page_id else None
        return self._req("GET", f"{objeto_id}/insights", token=token,
                         params={k: v for k, v in params.items() if v})

    def insights_anuncios(self, nivel: str = "campaign", rango: str = "last_7d", objeto_id: str | None = None) -> dict:
        self._requerir(self.cfg.ad_account, "META_AD_ACCOUNT_ID")
        return self.get(f"{objeto_id or self.cfg.ad_account}/insights", level=nivel, date_preset=rango, limit=50,
                        fields="campaign_name,adset_name,ad_name,spend,impressions,reach,frequency,clicks,"
                               "ctr,cpc,cpm,actions,cost_per_action_type,purchase_roas")

    # ---------------------------------------------------------------- anuncios
    def listar_campanas(self) -> dict:
        self._requerir(self.cfg.ad_account, "META_AD_ACCOUNT_ID")
        return self.get(f"{self.cfg.ad_account}/campaigns", limit=50,
                        fields="id,name,objective,status,effective_status,daily_budget,lifetime_budget,created_time")

    def buscar_intereses(self, consulta: str) -> dict:
        return self.get("search", type="adinterest", q=consulta, limit=15)

    def crear_campana(self, nombre: str, objetivo: str, presupuesto_diario: float | None = None) -> dict:
        self._requerir(self.cfg.ad_account, "META_AD_ACCOUNT_ID")
        datos: dict[str, Any] = {"name": nombre, "objective": objetivo, "status": "PAUSED",
                                 "special_ad_categories": []}
        if presupuesto_diario:  # presupuesto a nivel campaña (Advantage+ campaign budget)
            datos["daily_budget"] = int(round(presupuesto_diario * 100))
            datos["bid_strategy"] = "LOWEST_COST_WITHOUT_CAP"
        else:
            datos["is_adset_budget_sharing_enabled"] = "false"
        return self._req("POST", f"{self.cfg.ad_account}/campaigns", data=datos)

    def crear_conjunto(self, campana_id: str, nombre: str, objetivo_optimizacion: str, segmentacion: dict,
                       presupuesto_diario: float | None, inicio: str | None = None, fin: str | None = None,
                       evento_conversion: str | None = None) -> dict:
        self._requerir(self.cfg.ad_account, "META_AD_ACCOUNT_ID")
        datos: dict[str, Any] = {
            "name": nombre, "campaign_id": campana_id, "status": "PAUSED",
            "optimization_goal": objetivo_optimizacion, "billing_event": "IMPRESSIONS",
            "targeting": segmentacion, "start_time": inicio, "end_time": fin,
        }
        if presupuesto_diario:
            datos["daily_budget"] = int(round(presupuesto_diario * 100))
            datos["bid_strategy"] = "LOWEST_COST_WITHOUT_CAP"
        if objetivo_optimizacion == "OFFSITE_CONVERSIONS":
            self._requerir(self.cfg.pixel_id, "META_PIXEL_ID")
            datos["promoted_object"] = {"pixel_id": self.cfg.pixel_id,
                                        "custom_event_type": evento_conversion or "PURCHASE"}
        return self._req("POST", f"{self.cfg.ad_account}/adsets", data=datos)

    def subir_imagen_anuncio(self, archivo: str) -> str:
        self._requerir(self.cfg.ad_account, "META_AD_ACCOUNT_ID")
        if archivo.startswith("http"):
            contenido = requests.get(archivo, timeout=60).content
            nombre = archivo.rsplit("/", 1)[-1].split("?")[0] or "imagen.jpg"
        else:
            ruta = self._ruta_media(archivo)
            contenido, nombre = ruta.read_bytes(), ruta.name
        r = self._req("POST", f"{self.cfg.ad_account}/adimages", files={"filename": (nombre, contenido)})
        return next(iter(r["images"].values()))["hash"]

    def subir_video_anuncio(self, archivo: str) -> str:
        self._requerir(self.cfg.ad_account, "META_AD_ACCOUNT_ID")
        ruta = self._ruta_media(archivo)
        with ruta.open("rb") as f:
            r = self._req("POST", f"{self.cfg.ad_account}/advideos", base=self.base_video,
                          files={"source": (ruta.name, f, "video/mp4")}, timeout=900)
        return r["id"]

    def crear_anuncio(self, conjunto_id: str, nombre: str, texto: str, titulo: str, link: str,
                      llamada_accion: str, imagen: str | None = None, video: str | None = None,
                      descripcion: str | None = None, miniatura: str | None = None) -> dict:
        self._requerir(self.cfg.page_id, "META_PAGE_ID")
        cta = {"type": llamada_accion, "value": {"link": link}}
        historia: dict[str, Any] = {"page_id": self.cfg.page_id}
        if self.cfg.instagram_id:
            historia["instagram_user_id"] = self.cfg.instagram_id
        if video:
            video_data: dict[str, Any] = {"video_id": self.subir_video_anuncio(video), "message": texto,
                                          "title": titulo, "call_to_action": cta}
            if miniatura:
                video_data["image_hash"] = self.subir_imagen_anuncio(miniatura)
            historia["video_data"] = video_data
        elif imagen:
            link_data = {"image_hash": self.subir_imagen_anuncio(imagen), "link": link,
                         "message": texto, "name": titulo, "description": descripcion, "call_to_action": cta}
            historia["link_data"] = {k: v for k, v in link_data.items() if v is not None}
        else:
            raise MetaError("El anuncio necesita una imagen o un video")
        creativo = self._req("POST", f"{self.cfg.ad_account}/adcreatives",
                             data={"name": f"{nombre} - creativo", "object_story_spec": historia})
        return self._req("POST", f"{self.cfg.ad_account}/ads", data={
            "name": nombre, "adset_id": conjunto_id, "creative": {"creative_id": creativo["id"]},
            "status": "PAUSED"})

    def cambiar_estado(self, objeto_id: str, estado: str) -> dict:
        return self._req("POST", objeto_id, data={"status": estado})

    def cambiar_presupuesto(self, objeto_id: str, presupuesto_diario: float) -> dict:
        return self._req("POST", objeto_id, data={"daily_budget": int(round(presupuesto_diario * 100))})

    # ---------------------------------------------------------------- utilidades
    def _ruta_media(self, archivo: str) -> Path:
        ruta = Path(archivo)
        if not ruta.is_absolute():
            candidatos = [self.cfg.carpeta_media / archivo, self.cfg.carpeta_salidas / archivo,
                          self.cfg.carpeta_media.parent / archivo]
            ruta = next((c for c in candidatos if c.exists()), candidatos[0])
        if not ruta.exists():
            raise MetaError(f"No encuentro el archivo {archivo} (búscalo con listar_archivos_media)")
        return ruta
