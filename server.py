from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import shutil
import tempfile
import threading
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse


ROOT = Path(__file__).resolve().parent
WEB_ROOT = ROOT / "web"
DATA_PATH = ROOT / "data" / "warzone.json"
BACKUP_ROOT = DATA_PATH.parent / "backups"
DATA_LOCK = threading.Lock()
MAX_BODY_SIZE = 2 * 1024 * 1024
ENERGY_ROWS = ("attribute", "effect", "specialEffect")


class DataValidationError(ValueError):
    pass


def split_top_level(value: str) -> list[str]:
    parts: list[str] = []
    current: list[str] = []
    depth = 0
    for character in value:
        if character in "(（":
            depth += 1
        elif character in ")）":
            depth = max(0, depth - 1)
        if character == "-" and depth == 0:
            token = "".join(current).strip()
            if token:
                parts.append(token)
            current = []
        else:
            current.append(character)
    token = "".join(current).strip()
    if token:
        parts.append(token)
    return parts


def unknown_token(token: str, known: set[str]) -> str | None:
    token = token.strip()
    if not token:
        return None
    if token in known:
        return None

    without_repeat = re.sub(r"\*\d+$", "", token).strip()
    if without_repeat in known:
        return None

    if (
        len(without_repeat) > 2
        and without_repeat[0] in "(（"
        and without_repeat[-1] in ")）"
    ):
        inner = without_repeat[1:-1].strip()
        if inner in known:
            return None
        return without_repeat

    if without_repeat.startswith("垫（") and without_repeat.endswith("）"):
        inner = without_repeat[2:-1]
        nested_unknown = [
            candidate
            for candidate in (unknown_token(item, known) for item in split_top_level(inner))
            if candidate
        ]
        return nested_unknown[0] if nested_unknown else None

    annotation_index = without_repeat.find("（")
    if annotation_index > 0 and without_repeat.endswith("）"):
        base = without_repeat[:annotation_index].strip()
        if base in known:
            return None
        return base

    return without_repeat


def iter_sequences(data: dict) -> list[list[str]]:
    sequences: list[list[str]] = []
    for team in data.get("teams", []):
        for phase in team.get("flow", {}).get("phases", []):
            for step in phase.get("steps", []):
                if step.get("mode") == "alternating":
                    sequences.extend(
                        variant.get("sequence", []) for variant in step.get("variants", [])
                    )
                else:
                    sequences.append(step.get("sequence", []))
    return sequences


def find_unknown_operations(data: dict) -> list[str]:
    known = set(data.get("catalogs", {}).get("knownOperationTokens", []))
    unknown: set[str] = set()
    for sequence in iter_sequences(data):
        for block in sequence:
            for token in split_top_level(str(block)):
                candidate = unknown_token(token, known)
                if candidate:
                    unknown.add(candidate)
    return sorted(unknown)


def rebuild_character_index(data: dict) -> None:
    character_teams: dict[str, list[str]] = {
        character["id"]: [] for character in data["characters"]
    }
    for team in data["teams"]:
        for member in team["lineup"]:
            character_teams[member["characterId"]].append(team["id"])
    data.setdefault("indexes", {})["characterTeams"] = character_teams


def validate_dataset(data: object) -> dict:
    if not isinstance(data, dict):
        raise DataValidationError("数据根节点必须是对象")
    characters = data.get("characters")
    teams = data.get("teams")
    if not isinstance(characters, list):
        raise DataValidationError("角色列表必须是数组")
    if not isinstance(teams, list):
        raise DataValidationError("队伍列表必须是数组")

    catalogs = data.get("catalogs")
    if not isinstance(catalogs, dict):
        raise DataValidationError("配置目录必须是对象")
    professions = catalogs.get("professions")
    if (
        not isinstance(professions, list)
        or not all(isinstance(value, str) and value.strip() and value == value.strip() for value in professions)
        or len(set(professions)) != len(professions)
    ):
        raise DataValidationError("职业配置必须是名称不重复的文本数组")
    profession_set = set(professions)

    none_effect = catalogs.get("noneEffect")
    if not isinstance(none_effect, str) or not none_effect.strip() or none_effect != none_effect.strip():
        raise DataValidationError("无效应名称配置不能为空")

    taxonomy = catalogs.get("effectTaxonomy")
    if not isinstance(taxonomy, list) or len(taxonomy) != 6:
        raise DataValidationError("能量配置必须恰好包含六列")
    attribute_values: set[str] = set()
    effect_values: set[str] = {none_effect}
    for column in taxonomy:
        if not isinstance(column, dict):
            raise DataValidationError("能量配置的每一列都必须是对象")
        for row in ENERGY_ROWS:
            value = column.get(row)
            if value is not None and not isinstance(value, str):
                raise DataValidationError("能量配置单元格只能是文本或空值")
            if isinstance(value, str) and value.strip():
                if row == "attribute":
                    attribute_values.add(value)
                else:
                    effect_values.add(value)

    character_ids = [item.get("id") for item in characters if isinstance(item, dict)]
    team_ids = [item.get("id") for item in teams if isinstance(item, dict)]
    if len(character_ids) != len(characters) or len(set(character_ids)) != len(character_ids):
        raise DataValidationError("角色 ID 必须存在且唯一")
    if len(team_ids) != len(teams) or len(set(team_ids)) != len(team_ids):
        raise DataValidationError("队伍 ID 必须存在且唯一")
    character_id_set = set(character_ids)

    for character in characters:
        required_character_fields = ("name", "shortName", "rank", "profession", "attribute", "effect")
        if not all(str(character.get(key, "")).strip() for key in required_character_fields):
            raise DataValidationError("角色名称、简称、阶级、职业、属性和效应不能为空")
        if character.get("profession") not in profession_set:
            raise DataValidationError(f"角色 {character.get('name', character.get('id'))} 的职业未在职业配置中")
        if character.get("attribute") not in attribute_values:
            raise DataValidationError(f"角色 {character.get('name', character.get('id'))} 的属性未在能量配置中")
        if character.get("effect") not in effect_values:
            raise DataValidationError(f"角色 {character.get('name', character.get('id'))} 的效应未在能量配置中")
        if not isinstance(character.get("hasSignatureWeapon"), bool):
            raise DataValidationError("角色专武状态必须是有或无")
        resonance_count = character.get("weaponResonanceCount")
        if isinstance(resonance_count, bool) or not isinstance(resonance_count, int) or not 0 <= resonance_count <= 3:
            raise DataValidationError("角色武器共鸣数目必须是 0、1、2 或 3")

    for team in teams:
        if not all(str(team.get(key, "")).strip() for key in ("name", "displayName")):
            raise DataValidationError("队伍名称和显示名称不能为空")
        energy_ref = team.get("energyRef")
        if not isinstance(energy_ref, dict):
            raise DataValidationError(f"{team.get('displayName', team.get('id'))} 必须选择能量")
        energy_row = energy_ref.get("row")
        energy_column = energy_ref.get("column")
        if energy_row not in ENERGY_ROWS or isinstance(energy_column, bool) or not isinstance(energy_column, int) or not 0 <= energy_column < len(taxonomy):
            raise DataValidationError(f"{team.get('displayName', team.get('id'))} 的能量引用无效")
        energy_value = taxonomy[energy_column].get(energy_row)
        if not isinstance(energy_value, str) or not energy_value.strip():
            raise DataValidationError(f"{team.get('displayName', team.get('id'))} 引用的能量尚未配置")
        lineup = team.get("lineup")
        if not isinstance(lineup, list) or len(lineup) != 3:
            raise DataValidationError(f"{team.get('displayName', team.get('id'))} 必须恰好有三名角色")
        lineup_ids = [member.get("characterId") for member in lineup]
        if len(set(lineup_ids)) != 3 or not set(lineup_ids) <= character_id_set:
            raise DataValidationError(f"{team.get('displayName', team.get('id'))} 的三名角色必须有效且不重复")
        if team.get("leaderCharacterId") not in lineup_ids:
            raise DataValidationError("队长必须属于当前队伍")
        if team.get("starterCharacterId") not in lineup_ids:
            raise DataValidationError("首发必须属于当前队伍")
        phases = team.get("flow", {}).get("phases")
        if not isinstance(phases, list) or not phases:
            raise DataValidationError("队伍流程不能为空")
        for phase in phases:
            if phase.get("type") not in {"startup", "loop"}:
                raise DataValidationError("流程阶段只能是启动或循环")
            for step in phase.get("steps", []):
                if step.get("actorId") not in lineup_ids:
                    raise DataValidationError("流程中的操作角色必须属于当前队伍")
                if step.get("mode") == "alternating":
                    variants = step.get("variants")
                    if not isinstance(variants, list) or len(variants) < 2:
                        raise DataValidationError("交替步骤至少需要两个变体")
                    if not all(variant.get("sequence") for variant in variants):
                        raise DataValidationError("交替步骤的每个变体都不能为空")
                elif not step.get("sequence"):
                    raise DataValidationError("普通流程步骤不能为空")

    rebuild_character_index(data)
    return data


def save_dataset(data: dict) -> str:
    BACKUP_ROOT.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    backup_path = BACKUP_ROOT / f"warzone-{timestamp}.json"
    if DATA_PATH.exists():
        shutil.copy2(DATA_PATH, backup_path)

    with tempfile.NamedTemporaryFile(
        "w",
        encoding="utf-8",
        dir=DATA_PATH.parent,
        prefix=".warzone-",
        suffix=".tmp",
        delete=False,
    ) as temporary:
        json.dump(data, temporary, ensure_ascii=False, indent=2)
        temporary.write("\n")
        temporary.flush()
        os.fsync(temporary.fileno())
        temporary_path = Path(temporary.name)
    os.replace(temporary_path, DATA_PATH)

    backups = sorted(BACKUP_ROOT.glob("warzone-*.json"), reverse=True)
    for old_backup in backups[20:]:
        old_backup.unlink(missing_ok=True)
    return backup_path.name


class AppHandler(BaseHTTPRequestHandler):
    server_version = "PGRGuide/0.1"

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path == "/api/data":
            self._send_json(json.loads(DATA_PATH.read_text(encoding="utf-8")))
            return
        if path == "/favicon.ico":
            self.send_response(HTTPStatus.NO_CONTENT)
            self.end_headers()
            return

        relative = "index.html" if path in {"", "/"} else unquote(path.lstrip("/"))
        candidate = (WEB_ROOT / relative).resolve()
        if WEB_ROOT.resolve() not in candidate.parents and candidate != WEB_ROOT.resolve():
            self.send_error(HTTPStatus.FORBIDDEN)
            return
        if not candidate.is_file():
            candidate = WEB_ROOT / "index.html"
        content_type = mimetypes.guess_type(candidate.name)[0] or "application/octet-stream"
        payload = candidate.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def do_PUT(self) -> None:
        path = urlparse(self.path).path
        if path != "/api/data":
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json({"ok": False, "error": "请求长度无效"}, HTTPStatus.BAD_REQUEST)
            return
        if content_length <= 0 or content_length > MAX_BODY_SIZE:
            self._send_json({"ok": False, "error": "请求内容为空或过大"}, HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
            return
        try:
            payload = json.loads(self.rfile.read(content_length).decode("utf-8"))
            with DATA_LOCK:
                validated = validate_dataset(payload)
                unknown = find_unknown_operations(validated)
                if unknown:
                    self._send_json(
                        {"ok": False, "error": "unknown_operations", "tokens": unknown},
                        HTTPStatus.UNPROCESSABLE_ENTITY,
                    )
                    return
                backup = save_dataset(validated)
            self._send_json(
                {
                    "ok": True,
                    "savedAt": datetime.now().isoformat(timespec="seconds"),
                    "backup": backup,
                    "data": validated,
                }
            )
        except json.JSONDecodeError:
            self._send_json({"ok": False, "error": "JSON 格式无效"}, HTTPStatus.BAD_REQUEST)
        except DataValidationError as error:
            self._send_json({"ok": False, "error": str(error)}, HTTPStatus.UNPROCESSABLE_ENTITY)
        except Exception as error:
            self._send_json({"ok": False, "error": f"保存失败：{error}"}, HTTPStatus.INTERNAL_SERVER_ERROR)

    def log_message(self, format: str, *args: object) -> None:
        print(f"[{self.log_date_time_string()}] {format % args}")

    def _send_json(self, value: object, status: int = HTTPStatus.OK) -> None:
        payload = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)


def main() -> None:
    parser = argparse.ArgumentParser(description="PGR 战区配队与流程本地界面")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4174)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), AppHandler)
    print(f"PGR interface: http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
