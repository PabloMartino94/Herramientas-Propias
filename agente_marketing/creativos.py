"""Generación de creativos con IA de Google (los mismos modelos en los que se basa Pomelli).

- Imágenes: Nano Banana (gemini-nano-banana-2.1 por defecto; Nano Banana Pro para piezas con mucho texto).
- Video:    Gemini Omni Flash (gemini-omni-1.2-flash), clips de 3 a 15 s con audio.
- ADN de marca: lectura del sitio web para extraer tono, colores, logo e imágenes (estilo "Business DNA").

Usa la API key de Gemini de Google AI Studio (GEMINI_API_KEY). Se ejecuta en tu PC.
"""
from __future__ import annotations

import base64
import mimetypes
import re
import time
from html import unescape
from pathlib import Path
from urllib.parse import urljoin, urlparse

import requests

from .config import Config

MODELOS_IMAGEN = {
    "rapido": "gemini-nano-banana-2.1",
    "pro": "gemini-3-pro-image",          # mejor para texto dentro de la imagen y piezas premium
    "economico": "gemini-3.1-flash-lite-image",
}
FORMATOS_IMAGEN = {"1:1", "4:5", "9:16", "16:9", "3:4", "4:3", "2:3", "3:2"}
UA = {"User-Agent": "Mozilla/5.0 (compatible; agente-marketing/1.0)"}


class CreativosError(RuntimeError):
    pass


def _b64(ruta: Path) -> dict:
    mime = mimetypes.guess_type(ruta.name)[0] or "image/jpeg"
    return {"type": "image", "data": base64.b64encode(ruta.read_bytes()).decode("utf-8"), "mime_type": mime}


class Creativos:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self._client = None

    @property
    def client(self):
        if self._client is None:
            if not self.cfg.gemini_api_key:
                raise CreativosError("Falta GEMINI_API_KEY en .env (créala gratis en https://aistudio.google.com/apikey)")
            from google import genai
            self._client = genai.Client(api_key=self.cfg.gemini_api_key)
        return self._client

    # ------------------------------------------------------------------ imágenes
    def generar_imagen(self, instruccion: str, referencias: list[Path], formato: str, calidad: str,
                       salida: Path) -> Path:
        modelo = MODELOS_IMAGEN.get(calidad, self.cfg.modelo_imagen)
        if calidad == "rapido":
            modelo = self.cfg.modelo_imagen
        entrada: str | list = instruccion
        if referencias:
            entrada = [{"type": "text", "text": instruccion}, *(_b64(r) for r in referencias)]
        interaccion = self.client.interactions.create(
            model=modelo, input=entrada,
            response_format={"type": "image", "mime_type": "image/png",
                             "aspect_ratio": formato if formato in FORMATOS_IMAGEN else "1:1",
                             "image_size": "2K" if calidad == "pro" else "1K"},
            timeout=300,
        )
        imagen = getattr(interaccion, "output_image", None)
        if not imagen or not imagen.data:
            texto = getattr(interaccion, "output_text", "") or ""
            raise CreativosError(f"El modelo no devolvió imagen (estado {interaccion.status}). {texto[:500]}")
        salida.write_bytes(base64.b64decode(imagen.data))
        return salida

    # ------------------------------------------------------------------ video
    def generar_video(self, instruccion: str, imagen_inicial: Path | None, formato: str, segundos: int,
                      resolucion: str, salida: Path) -> Path:
        segundos = max(3, min(int(segundos), 15))
        entrada: str | list = instruccion
        if imagen_inicial:
            entrada = [_b64(imagen_inicial), {"type": "text", "text": instruccion}]
        interaccion = self.client.interactions.create(
            model=self.cfg.modelo_video, input=entrada,
            response_format={"type": "video", "aspect_ratio": "16:9" if formato == "16:9" else "9:16",
                             "resolution": resolucion if resolucion in {"360p", "720p", "1080p"} else "720p",
                             "duration": f"{segundos}s"},
            timeout=900,
        )
        video = getattr(interaccion, "output_video", None)
        if video and video.data:
            salida.write_bytes(base64.b64decode(video.data))
        elif video and video.uri:
            r = requests.get(video.uri, headers={"x-goog-api-key": self.cfg.gemini_api_key}, timeout=300)
            r.raise_for_status()
            salida.write_bytes(r.content)
        else:
            texto = getattr(interaccion, "output_text", "") or ""
            raise CreativosError(f"El modelo no devolvió video (estado {interaccion.status}). {texto[:500]}")
        return salida

    # ------------------------------------------------------------------ ADN de marca
    @staticmethod
    def analizar_sitio(url: str) -> dict:
        """Extrae del sitio lo necesario para un ADN de marca: textos, colores, logo e imágenes."""
        if not urlparse(url).scheme:
            url = "https://" + url
        r = requests.get(url, headers=UA, timeout=30)
        r.raise_for_status()
        html = r.text

        def meta(nombre: str) -> str:
            m = re.search(rf'<meta[^>]+(?:name|property)=["\']{re.escape(nombre)}["\'][^>]*content=["\']([^"\']*)',
                          html, re.I) or re.search(
                rf'<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:name|property)=["\']{re.escape(nombre)}["\']', html, re.I)
            return unescape(m.group(1)).strip() if m else ""

        titulo = re.search(r"<title[^>]*>(.*?)</title>", html, re.I | re.S)
        cuerpo = re.sub(r"<(script|style|noscript|svg)[^>]*>.*?</\1>", " ", html, flags=re.I | re.S)
        titulos = [unescape(re.sub(r"<[^>]+>", "", t)).strip()
                   for t in re.findall(r"<h[1-3][^>]*>(.*?)</h[1-3]>", cuerpo, re.I | re.S)]
        texto = re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", cuerpo))).strip()

        # Colores: hex en estilos inline/CSS embebido y en hojas de estilo del mismo dominio (máx. 2)
        css = " ".join(re.findall(r"<style[^>]*>(.*?)</style>", html, re.I | re.S))
        for href in re.findall(r'<link[^>]+rel=["\']stylesheet["\'][^>]*href=["\']([^"\']+)', html, re.I)[:2]:
            try:
                css += requests.get(urljoin(url, href), headers=UA, timeout=15).text[:300_000]
            except requests.RequestException:
                pass
        conteo: dict[str, int] = {}
        for c in re.findall(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b", css + html):
            c = c.lower()
            c = "".join(ch * 2 for ch in c) if len(c) == 3 else c
            if c not in {"ffffff", "000000"}:
                conteo[c] = conteo.get(c, 0) + 1
        colores = [f"#{c}" for c, _ in sorted(conteo.items(), key=lambda x: -x[1])[:8]]

        imagenes = []
        for src in re.findall(r'<img[^>]+(?:src|data-src)=["\']([^"\']+)', html, re.I):
            if not src.startswith("data:") and not src.lower().endswith(".svg"):
                imagenes.append(urljoin(url, src))
        logo = next((i for i in imagenes if "logo" in i.lower()), "")
        icono = re.search(r'<link[^>]+rel=["\'][^"\']*icon[^"\']*["\'][^>]*href=["\']([^"\']+)', html, re.I)
        return {
            "url": url,
            "titulo": unescape(titulo.group(1)).strip() if titulo else "",
            "descripcion": meta("description") or meta("og:description"),
            "imagen_principal": urljoin(url, meta("og:image")) if meta("og:image") else "",
            "logo": logo or (urljoin(url, icono.group(1)) if icono else ""),
            "colores_frecuentes": colores,
            "encabezados": [t for t in titulos if t][:25],
            "texto": texto[:6000],
            "imagenes": list(dict.fromkeys(imagenes))[:30],
        }

    @staticmethod
    def descargar_imagen(url: str, carpeta: Path, nombre: str | None = None) -> Path:
        r = requests.get(url, headers=UA, timeout=60)
        r.raise_for_status()
        tipo = r.headers.get("content-type", "").split(";")[0]
        if not tipo.startswith("image/"):
            raise CreativosError(f"La URL no es una imagen ({tipo})")
        ext = mimetypes.guess_extension(tipo) or ".jpg"
        ext = ".jpg" if ext in {".jpe", ".jfif"} else ext
        base = re.sub(r"[^\w\-]+", "_", nombre or Path(urlparse(url).path).stem or "imagen")[:60]
        destino = carpeta / f"{base}{ext}"
        if destino.exists():
            destino = carpeta / f"{base}_{int(time.time())}{ext}"
        destino.write_bytes(r.content)
        return destino
