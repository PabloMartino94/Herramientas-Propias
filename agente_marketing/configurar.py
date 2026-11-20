"""Crea (una sola vez) o actualiza el agente y su entorno en Claude Managed Agents.

Uso:  python -m agente_marketing.configurar
Guarda los IDs en .agent_ids.json. Volver a ejecutarlo actualiza el agente (nueva versión).
"""
from __future__ import annotations

import json

import anthropic

from . import config
from .prompts import SISTEMA, SISTEMA_WEB
from .tools import DEFINICIONES

MODELO = "claude-opus-5-5"


def definicion_agente(cfg: config.Config) -> dict:
    web = cfg.investigacion_web
    herramientas = [
        {
            # Sandbox de Anthropic: aquí NO hay tokens de Meta. Solo se usa para investigación web.
            "type": "agent_toolset_20260401",
            "default_config": {"enabled": False, "permission_policy": {"type": "auto"}},
            "configs": [
                {"name": "web_search", "enabled": web},
                {"name": "web_fetch", "enabled": web},
            ],
        },
        *({"type": "custom", **d} for d in DEFINICIONES),
    ]
    return {
        "name": "Agente de Marketing Meta",
        "model": MODELO,
        "system": SISTEMA + (SISTEMA_WEB if web else ""),
        "tools": herramientas,
    }


def main() -> None:
    cfg = config.cargar()
    client = anthropic.Anthropic()
    ids = json.loads(cfg.archivo_ids.read_text()) if cfg.archivo_ids.exists() else {}

    red = {"type": "unrestricted"} if cfg.investigacion_web else {
        "type": "limited", "allow_package_managers": False, "allow_mcp_servers": False}
    if ids.get("entorno_id") and ids.get("red") == red["type"]:
        print(f"Entorno existente: {ids['entorno_id']}")
    else:
        entorno = client.beta.environments.create(
            name=f"marketing-meta-{red['type']}", config={"type": "cloud", "networking": red})
        ids["entorno_id"], ids["red"] = entorno.id, red["type"]
        print(f"Entorno creado: {entorno.id} (red {red['type']})")

    definicion = definicion_agente(cfg)
    if ids.get("agente_id"):
        actual = client.beta.agents.retrieve(ids["agente_id"])
        agente = client.beta.agents.update(ids["agente_id"], version=actual.version, **definicion)
        print(f"Agente actualizado: {agente.id} (versión {agente.version})")
    else:
        agente = client.beta.agents.create(**definicion)
        print(f"Agente creado: {agente.id} (versión {agente.version})")
    ids["agente_id"] = agente.id

    cfg.archivo_ids.write_text(json.dumps(ids, indent=2))
    print(f"IDs guardados en {cfg.archivo_ids.name}. Ahora ejecuta: python -m agente_marketing")


if __name__ == "__main__":
    main()
