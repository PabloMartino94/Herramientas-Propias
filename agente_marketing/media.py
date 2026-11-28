"""Creación de videos promocionales (Reels / anuncios) con ffmpeg a partir de imágenes del producto."""
from __future__ import annotations

import shutil
import subprocess
import tempfile
import textwrap
import time
from pathlib import Path

FORMATOS = {"vertical": (1080, 1920), "cuadrado": (1080, 1080), "horizontal": (1920, 1080)}
FUENTES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
]
EXT_IMAGEN = {".jpg", ".jpeg", ".png", ".webp"}
EXT_VIDEO = {".mp4", ".mov", ".m4v"}
EXT_AUDIO = {".mp3", ".m4a", ".wav", ".aac"}


def _fuente() -> str | None:
    for f in FUENTES:
        if Path(f).exists():
            return f
    try:
        r = subprocess.run(["fc-match", "-f", "%{file}", "sans:bold"], capture_output=True, text=True, timeout=10)
        return r.stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


def _escapar_ruta(ruta: str) -> str:
    return ruta.replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def crear_video_promocional(imagenes: list[Path], textos: list[str], salida: Path, *,
                            segundos_por_imagen: float = 3.0, formato: str = "vertical",
                            musica: Path | None = None) -> Path:
    if not shutil.which("ffmpeg"):
        raise RuntimeError("ffmpeg no está instalado. Instálalo (https://ffmpeg.org) para crear videos.")
    if not imagenes:
        raise ValueError("Se necesita al menos una imagen")
    ancho, alto = FORMATOS.get(formato, FORMATOS["vertical"])
    fuente = _fuente()
    fps = 30
    frames = int(segundos_por_imagen * fps)
    tmp = Path(tempfile.mkdtemp(prefix="video_"))

    cmd = ["ffmpeg", "-y"]
    for img in imagenes:
        cmd += ["-i", str(img)]  # una sola imagen: zoompan genera los cuadros del clip
    if musica:
        cmd += ["-i", str(musica)]

    filtros = []
    for i, _ in enumerate(imagenes):
        # Rellena el cuadro, aplica un zoom suave (efecto Ken Burns) y agrega el texto
        f = (f"[{i}:v]scale={ancho * 2}:{alto * 2}:force_original_aspect_ratio=increase,"
             f"crop={ancho * 2}:{alto * 2},"
             f"zoompan=z='min(zoom+0.0008,1.08)':d={frames}:s={ancho}x{alto}:fps={fps},setsar=1,trim=duration={segundos_por_imagen},setpts=PTS-STARTPTS")
        texto = textos[i] if i < len(textos) else ""
        if texto and fuente:
            archivo_txt = tmp / f"t{i}.txt"
            tam = int(ancho / 14)
            texto = "\n".join(textwrap.wrap(texto, width=max(int(ancho / (tam * 0.62)), 10)))
            archivo_txt.write_text(texto, encoding="utf-8")
            f += (f",drawtext=fontfile='{_escapar_ruta(fuente)}':textfile='{_escapar_ruta(str(archivo_txt))}':"
                  f"expansion=none:fontcolor=white:fontsize={tam}:line_spacing=12:box=1:boxcolor=black@0.55:boxborderw=28:"
                  f"x=(w-text_w)/2:y=h*0.72-text_h/2")
        f += f",fade=t=in:st=0:d=0.3,fade=t=out:st={max(segundos_por_imagen - 0.3, 0)}:d=0.3[v{i}]"
        filtros.append(f)
    filtros.append("".join(f"[v{i}]" for i in range(len(imagenes))) + f"concat=n={len(imagenes)}:v=1:a=0[vout]")

    cmd += ["-filter_complex", ";".join(filtros), "-map", "[vout]"]
    if musica:
        duracion = segundos_por_imagen * len(imagenes)
        cmd += ["-map", f"{len(imagenes)}:a", "-af", f"afade=t=out:st={max(duracion - 1, 0)}:d=1",
                "-c:a", "aac", "-b:a", "128k", "-shortest"]
    cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", str(fps), "-movflags", "+faststart", str(salida)]

    r = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
    shutil.rmtree(tmp, ignore_errors=True)
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg falló: {r.stderr[-1500:]}")
    return salida


def nombre_salida(carpeta: Path, prefijo: str, ext: str) -> Path:
    return carpeta / f"{prefijo}_{time.strftime('%Y%m%d_%H%M%S')}{ext}"


def unir_videos(videos: list[Path], salida: Path, *, formato: str = "vertical", musica: Path | None = None,
                texto_final: str = "", volumen_original: float = 1.0) -> Path:
    """Une varios clips (IA o propios) en un solo video, normalizando tamaño, con música y un cierre con texto."""
    if not shutil.which("ffmpeg"):
        raise RuntimeError("ffmpeg no está instalado. Instálalo (https://ffmpeg.org) para editar videos.")
    if not videos:
        raise ValueError("Se necesita al menos un video")
    ancho, alto = FORMATOS.get(formato, FORMATOS["vertical"])
    fuente = _fuente()
    tmp = Path(tempfile.mkdtemp(prefix="union_"))
    cmd = ["ffmpeg", "-y"]
    for v in videos:
        cmd += ["-i", str(v)]
    n = len(videos)
    if musica:
        cmd += ["-i", str(musica)]
    filtros, etiquetas = [], []
    for i, v in enumerate(videos):
        filtros.append(f"[{i}:v]scale={ancho}:{alto}:force_original_aspect_ratio=increase,crop={ancho}:{alto},"
                       f"fps=30,setsar=1,format=yuv420p[v{i}]")
        if _tiene_audio(v):
            filtros.append(f"[{i}:a]aresample=44100,aformat=channel_layouts=stereo,volume={volumen_original}[a{i}]")
        else:
            dur = _duracion(v)
            filtros.append(f"anullsrc=r=44100:cl=stereo,atrim=duration={dur}[a{i}]")
        etiquetas.append(f"[v{i}][a{i}]")
    filtros.append("".join(etiquetas) + f"concat=n={n}:v=1:a=1[vc][ac]")
    salida_v = "[vc]"
    if texto_final and fuente:
        total = sum(_duracion(v) for v in videos)
        archivo_txt = tmp / "final.txt"
        tam = int(ancho / 14)
        archivo_txt.write_text("\n".join(textwrap.wrap(texto_final, width=max(int(ancho / (tam * 0.62)), 10))),
                               encoding="utf-8")
        filtros.append(f"[vc]drawtext=fontfile='{_escapar_ruta(fuente)}':textfile='{_escapar_ruta(str(archivo_txt))}':"
                       f"expansion=none:fontcolor=white:fontsize={tam}:line_spacing=12:box=1:boxcolor=black@0.6:"
                       f"boxborderw=28:x=(w-text_w)/2:y=h*0.72-text_h/2:enable='gte(t,{max(total - 3, 0)})'[vt]")
        salida_v = "[vt]"
    salida_a = "[ac]"
    if musica:
        filtros.append(f"[{n}:a]aresample=44100,aformat=channel_layouts=stereo,volume=0.35[m];"
                       f"[ac][m]amix=inputs=2:duration=first:dropout_transition=0[am]")
        salida_a = "[am]"
    cmd += ["-filter_complex", ";".join(filtros), "-map", salida_v, "-map", salida_a,
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart", str(salida)]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
    shutil.rmtree(tmp, ignore_errors=True)
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg falló: {r.stderr[-1500:]}")
    return salida


def _duracion(video: Path) -> float:
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(video)],
                       capture_output=True, text=True, timeout=60)
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 0.0


def _tiene_audio(video: Path) -> bool:
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index",
                        "-of", "csv=p=0", str(video)], capture_output=True, text=True, timeout=60)
    return bool(r.stdout.strip())
