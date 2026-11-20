"""Chat con el agente de marketing.

Uso:
    python -m agente_marketing              # nueva sesión
    python -m agente_marketing --continuar  # retoma la última sesión
    python -m agente_marketing --tarea "Crea el calendario de contenido de diciembre"  # una tarea y termina
"""
from __future__ import annotations

import argparse
import json
import sys

import anthropic

from . import config
from .tools import Herramientas, necesita_aprobacion

MAX_RESULTADO = 30_000
SALIR = {"salir", "exit", "quit", ":q"}


def _texto(resultado) -> str:
    t = resultado if isinstance(resultado, str) else json.dumps(resultado, ensure_ascii=False, indent=1, default=str)
    return t if len(t) <= MAX_RESULTADO else t[:MAX_RESULTADO] + "\n...(recortado)"


def _aprobar(nombre: str, entrada: dict, modo_prueba: bool) -> bool:
    print("\n" + "=" * 60)
    print(f"🔐 El agente quiere ejecutar: {nombre}" + ("  [MODO PRUEBA: se simula]" if modo_prueba else ""))
    print(json.dumps(entrada, ensure_ascii=False, indent=2))
    print("=" * 60)
    while True:
        r = input("¿Aprobar? (s/n): ").strip().lower()
        if r in {"s", "si", "sí", "y"}:
            return True
        if r in {"n", "no"}:
            return False


class Ejecutor:
    def __init__(self, client: anthropic.Anthropic, sesion_id: str, herramientas: Herramientas, cfg: config.Config):
        self.client, self.sesion_id, self.h, self.cfg = client, sesion_id, herramientas, cfg
        self.vistos: set[str] = set()

    def enviar(self, eventos: list[dict]) -> None:
        self.client.beta.sessions.events.send(session_id=self.sesion_id, events=eventos)

    def herramienta(self, ev) -> None:
        nombre, entrada = ev.name, dict(ev.input or {})
        if necesita_aprobacion(nombre, entrada) and not _aprobar(nombre, entrada, self.cfg.modo_prueba):
            texto, error = "El usuario RECHAZÓ esta acción. Pregúntale qué quiere cambiar.", True
        else:
            print(f"\n⚙️  {nombre}...", flush=True)
            try:
                texto, error = _texto(self.h.ejecutar(nombre, entrada)), False
            except Exception as e:  # el error vuelve al agente para que lo corrija
                texto, error = f"Error: {e}", True
                print(f"   ⚠️  {e}")
        self.enviar([{"type": "user.custom_tool_result", "custom_tool_use_id": ev.id,
                      "content": [{"type": "text", "text": texto}], "is_error": error}])

    def manejar(self, ev) -> bool:
        """Procesa un evento. Devuelve True cuando el turno terminó."""
        nuevo = ev.id not in self.vistos
        self.vistos.add(ev.id)
        if nuevo:
            if ev.type == "agent.message":
                for b in ev.content:
                    if b.type == "text":
                        print(b.text, end="", flush=True)
            elif ev.type == "agent.custom_tool_use":
                self.herramienta(ev)
            elif ev.type in {"agent.tool_use", "agent.mcp_tool_use"}:
                if getattr(ev, "evaluated_permission", None) == "ask":
                    ok = _aprobar(ev.name, dict(ev.input or {}), False)
                    self.enviar([{"type": "user.tool_confirmation", "tool_use_id": ev.id,
                                  "result": "allow" if ok else "deny"}])
                else:
                    print(f"\n🔎 {ev.name}", flush=True)
            elif ev.type == "session.error":
                print(f"\n❌ Error de sesión: {ev}", file=sys.stderr)
        if ev.type == "session.status_terminated":
            print("\n--- La sesión terminó ---")
            return True
        if ev.type == "session.status_idle":
            motivo = ev.stop_reason.type
            if motivo == "requires_action":
                return False
            if motivo == "budget_reached":
                print("\n💸 Se alcanzó el presupuesto de Claude de esta sesión "
                      "(PRESUPUESTO_SESION_CLAUDE_USD). Inicia una sesión nueva para seguir.")
            elif motivo == "retries_exhausted":
                print("\n❌ El agente falló tras varios reintentos.", file=sys.stderr)
            return True
        return False

    def turno(self, mensaje: str) -> None:
        intentos = 0
        primero = True
        while True:
            try:
                with self.client.beta.sessions.events.stream(session_id=self.sesion_id) as stream:
                    if primero:
                        self.enviar([{"type": "user.message", "content": [{"type": "text", "text": mensaje}]}])
                        primero = False
                    else:  # reconexión: recuperar lo que se perdió
                        fin = False
                        for ev in self.client.beta.sessions.events.list(session_id=self.sesion_id):
                            nuevo = ev.id not in self.vistos
                            termino = self.manejar(ev)
                            if nuevo:
                                fin = termino
                        if fin:
                            return
                    for ev in stream:
                        if self.manejar(ev):
                            print()
                            return
                return
            except (anthropic.APIConnectionError, anthropic.InternalServerError) as e:
                intentos += 1
                if intentos > 3:
                    raise
                print(f"\n(reconectando: {e})", file=sys.stderr)

    def marcar_historial(self) -> None:
        for ev in self.client.beta.sessions.events.list(session_id=self.sesion_id):
            self.vistos.add(ev.id)


def main() -> None:
    p = argparse.ArgumentParser(description="Agente de marketing para Facebook e Instagram")
    p.add_argument("--continuar", action="store_true", help="retomar la última sesión")
    p.add_argument("--tarea", help="ejecuta una sola tarea y termina")
    args = p.parse_args()

    cfg = config.cargar()
    if not cfg.archivo_ids.exists():
        sys.exit("Primero ejecuta: python -m agente_marketing.configurar")
    ids = json.loads(cfg.archivo_ids.read_text())
    client = anthropic.Anthropic()

    if args.continuar and ids.get("ultima_sesion"):
        sesion_id = ids["ultima_sesion"]
        print(f"Retomando sesión {sesion_id}")
    else:
        sesion = client.beta.sessions.create(
            agent=ids["agente_id"], environment_id=ids["entorno_id"], title="Marketing Meta",
            budget={"type": "limit",
                    "max_list_cost": {"amount": str(int(cfg.presupuesto_sesion_usd * 100)), "currency": "USD"}})
        sesion_id = sesion.id
        ids["ultima_sesion"] = sesion_id
        cfg.archivo_ids.write_text(json.dumps(ids, indent=2))
        print(f"Sesión: https://platform.claude.com/workspaces/default/sessions/{sesion_id}")

    ejecutor = Ejecutor(client, sesion_id, Herramientas(cfg), cfg)
    if args.continuar:
        ejecutor.marcar_historial()
    print("🟡 MODO_PRUEBA activo: nada se publica ni se gasta de verdad.\n" if cfg.modo_prueba
          else "🔴 MODO REAL: las acciones aprobadas se ejecutan en Meta.\n")

    mensaje = args.tarea
    if not mensaje and not args.continuar:
        brief = cfg.carpeta_media.parent / "producto.md"
        mensaje = "Hola. Revisa la memoria y el estado de las cuentas y propón los próximos pasos para vender más."
        if brief.exists():
            mensaje += f"\n\nBrief del producto:\n{brief.read_text(encoding='utf-8')}"
        print(f"Tú: {mensaje.splitlines()[0]}\n")
    while True:
        if mensaje:
            ejecutor.turno(mensaje)
        if args.tarea:
            break
        try:
            mensaje = input("\nTú: ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if mensaje.lower() in SALIR:
            break
    print("Hasta luego. Retoma con: python -m agente_marketing --continuar")


if __name__ == "__main__":
    main()
