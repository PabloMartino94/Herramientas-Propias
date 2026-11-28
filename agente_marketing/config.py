"""Carga de configuración desde .env."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

RAIZ = Path(__file__).resolve().parent.parent
load_dotenv(RAIZ / ".env")


def _bool(nombre: str, defecto: bool) -> bool:
    valor = os.getenv(nombre)
    if valor is None or valor == "":
        return defecto
    return valor.strip().lower() in {"1", "true", "si", "sí", "yes"}


@dataclass(frozen=True)
class Config:
    meta_token: str
    page_id: str
    instagram_id: str
    ad_account_id: str
    pixel_id: str
    graph_version: str
    modo_prueba: bool
    presupuesto_diario_maximo: float
    presupuesto_sesion_usd: float
    investigacion_web: bool
    gemini_api_key: str
    modelo_imagen: str
    modelo_video: str
    limite_imagenes_sesion: int
    carpeta_media: Path
    carpeta_salidas: Path
    archivo_memoria: Path
    archivo_marca: Path
    archivo_registro: Path
    archivo_ids: Path

    @property
    def ad_account(self) -> str:
        if not self.ad_account_id:
            return ""
        return self.ad_account_id if self.ad_account_id.startswith("act_") else f"act_{self.ad_account_id}"


def cargar() -> Config:
    cfg = Config(
        meta_token=os.getenv("META_ACCESS_TOKEN", "").strip(),
        page_id=os.getenv("META_PAGE_ID", "").strip(),
        instagram_id=os.getenv("META_INSTAGRAM_ID", "").strip(),
        ad_account_id=os.getenv("META_AD_ACCOUNT_ID", "").strip(),
        pixel_id=os.getenv("META_PIXEL_ID", "").strip(),
        graph_version=os.getenv("META_GRAPH_VERSION", "v24.0").strip(),
        modo_prueba=_bool("MODO_PRUEBA", True),
        presupuesto_diario_maximo=float(os.getenv("PRESUPUESTO_DIARIO_MAXIMO", "20")),
        presupuesto_sesion_usd=float(os.getenv("PRESUPUESTO_SESION_CLAUDE_USD", "5")),
        investigacion_web=_bool("HABILITAR_INVESTIGACION_WEB", False),
        gemini_api_key=(os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip(),
        modelo_imagen=os.getenv("MODELO_IMAGEN", "gemini-nano-banana-2.1").strip(),
        modelo_video=os.getenv("MODELO_VIDEO", "gemini-omni-1.2-flash").strip(),
        limite_imagenes_sesion=int(os.getenv("LIMITE_IMAGENES_SESION", "20")),
        carpeta_media=RAIZ / "media",
        carpeta_salidas=RAIZ / "salidas",
        archivo_memoria=RAIZ / "memoria_marketing.md",
        archivo_marca=RAIZ / "marca.md",
        archivo_registro=RAIZ / "registro_acciones.jsonl",
        archivo_ids=RAIZ / ".agent_ids.json",
    )
    cfg.carpeta_media.mkdir(exist_ok=True)
    cfg.carpeta_salidas.mkdir(exist_ok=True)
    return cfg
