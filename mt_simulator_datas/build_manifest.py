#!/usr/bin/env python3
"""Flatten legacy MT simulator catalogs into manifest.json (no data copied)."""
import argparse
import json
import os
from pathlib import Path
import re
from urllib.parse import quote

def read(path):
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as e:
        raise ValueError(f"{path}: {e}") from e

def build(data_dir):
    def rel(path):
        return quote(Path(os.path.relpath(path.resolve(), data_dir)).as_posix(), safe="/.-_")
    def relative_file(root, name, suffix):
        if not isinstance(name, str) or not name.endswith(suffix) or not name.strip():
            raise ValueError(f"Invalid {suffix} path: {name!r}")
        path = (root / name).resolve()
        if not path.is_file():
            raise ValueError(f"Missing file: {path}")
        return path

    course_dir = data_dir / "courses"
    auto_dir = data_dir / "auto_simulate"
    car_dir = data_dir / "cars"
    cat = read(course_dir / "index.json")
    if not isinstance(cat.get("courses"), list):
        raise ValueError("courses/index.json: courses must be a list")
    autos = {}
    def auto_add(m, base, key="file"):
        path = relative_file(base, m[key], ".json")
        identity = (m["mapSize"], m["mapIndexHash"])
        if not isinstance(identity[0], int) or not isinstance(identity[1], str):
            raise ValueError(f"Invalid auto identity: {path}")
        autos[identity] = {"mapFile": m.get("mapFile", ""), "mapSize": identity[0],
                           "mapIndexHash": identity[1], "path": rel(path)}

    auto_index = auto_dir / "index.json"
    if auto_index.exists():
        ac = read(auto_index)
        if ac.get("format") != "mt-auto-catalog-v1":
            raise ValueError(f"Invalid auto catalog: {auto_index}")
        for m in ac["maps"]:
            auto_add(m, auto_dir)

    forests = {}
    def forest(folder):
        if folder is None or folder == "":
            return None
        folder = (course_dir / folder).resolve()
        if folder in forests:
            return forests[folder]
        idx = read(folder / "index.json")
        if (idx.get("format"), idx.get("crs"), idx.get("tile_degrees"), idx.get("size"), idx.get("row_order")) != ("mt-forest-v1", "EPSG:4326", .1, 512, "north-to-south"):
            raise ValueError(f"Invalid forest index: {folder}")
        out = {k: v for k,v in idx.items() if k != "tiles"}
        out["tiles"] = []
        for t in idx["tiles"]:
            if t["file"] != f"{t['x']}_{t['y']}.png":
                raise ValueError(f"Invalid forest tile: {t}")
            out["tiles"].append({**t, "path": rel(relative_file(folder, t["file"], ".png"))})
        forests[folder] = out
        return out

    default_forest = cat.get("forest")
    if default_forest is None and (data_dir / "forest" / "index.json").is_file():
        default_forest = "../forest"
    result = {"format": "mt-simulator-manifest-v1", "courseDirectory": rel(course_dir) + "/",
              "courses": [], "forest": forest(default_forest), "cars": [], "autoSimulations": []}
    seen = set()
    for c in cat["courses"]:
        c = {"file":c} if isinstance(c,str) else c
        name = c["file"]
        if Path(name).name != name or "/" in name or "\\" in name or name in seen:
            raise ValueError(f"Invalid/duplicate course name: {name}")
        seen.add(name)
        path = relative_file(course_dir, name, ".mtmap")
        item = {"file":name, "path":rel(path), "name":c.get("name", name)}
        p = re.fullmatch(r"(.+)\.part(\d{4})-of-(\d{4})-(\d+)-([0-9a-f]{12})(\.mtmap)", name, re.I)
        if p:
            stem, num, count, size, ident, ext = p.groups()
            if int(num) != 1 or int(count) < 2:
                raise ValueError(f"Course must point to first part: {name}")
            total = 0
            first_size = path.stat().st_size
            for i in range(1, int(count)+1):
                part = relative_file(course_dir, f"{stem}.part{i:04d}-of-{count}-{size}-{ident}{ext}", ".mtmap")
                part_size = part.stat().st_size
                if (i < int(count) and part_size != first_size) or not 0 < part_size <= first_size:
                    raise ValueError(f"Incorrect part size: {part}")
                total += part_size
            if total != int(size):
                raise ValueError(f"Incorrect total size: {name}")
        else:
            total = path.stat().st_size
        if "size" in c and c["size"] != total:
            print(c["size"], total)
            raise ValueError(f"Catalog size mismatch: {name}")
        item["size"] = total
        if "forest" in c and c["forest"] != default_forest:
            item["forest"] = forest(c["forest"])
        if c.get("searchIndex"):
            idx_path = relative_file(course_dir, c["searchIndex"], ".json")
            idx = read(idx_path)
            if idx.get("format") != "mt-destination-index-v1" or idx.get("mapSize") != total:
                raise ValueError(f"Search index does not match map: {idx_path}")
            search = {k:idx[k] for k in ("format", "mapSize", "mapIndexHash")}
            search["parts"] = [
                {"path":rel(relative_file(idx_path.parent, p["file"], ".mtidx")),
                 "bytes":p["bytes"], "raw":p["raw"]} for p in idx["parts"]
            ]
            for p, old in zip(search["parts"], idx["parts"]):
                if (idx_path.parent / old["file"]).stat().st_size != p["bytes"]:
                    raise ValueError(f"Search part size mismatch: {old['file']}")
            item["search"] = search
            if idx.get("autoSimulations"):
                auto_add({**idx,"mapFile":name}, idx_path.parent, "autoSimulations")
        result["courses"].append(item)
    car_files = set(car_dir.glob("*.mtcar"))
    if (car_dir / "index.json").is_file():
        for name in read(car_dir / "index.json"):
            car_files.add(relative_file(car_dir, name, ".mtcar"))
    result["cars"] = sorted(rel(p) for p in car_files if p.is_file() and not p.name.startswith("."))
    result["autoSimulations"] = list(autos.values())
    return result

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, help="Default: folder containing this script (mt_simulator_datas)")
    parser.add_argument("--force", action="store_true", help="Overwrite existing manifest.json")
    args = parser.parse_args()
    data_dir = args.data_dir.resolve() if args.data_dir else Path(__file__).resolve().parent
    target = data_dir / "manifest.json"
    if target.exists() and not args.force:
        parser.error("manifest.json already exists; use --force to replace it")
    try:
        m = build(data_dir)
        tmp = target.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(m, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        tmp.replace(target)
    except (ValueError, OSError, KeyError, TypeError) as e:
        parser.exit(1, f"Manifest generation failed: {e}\n")
    print(f"{target}: {len(m['courses'])} courses, {len(m['cars'])} cars, {len(m['autoSimulations'])} auto datasets")

if __name__ == "__main__":
    main()
