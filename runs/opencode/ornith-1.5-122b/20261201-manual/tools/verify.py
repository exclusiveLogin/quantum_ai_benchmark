#!/usr/bin/env python3
"""DoD checker for the Quantum Neural Core arena.

Usage:  python verify.py <project_dir>

Prints one PASS/FAIL line per check and a final summary. Exit code 0 only if
every check passes. Content-based (heuristic) so it stays fair across different
model-generated file layouts: it greps the sources instead of demanding exact
filenames.
"""
import sys, os, re, json, glob, subprocess, shutil

SKIP_DIRS = {"node_modules", ".git", "dist", ".factory", "docs"}


def read_all(root, exts=(".ts", ".tsx", ".css", ".scss", ".json", ".html", ".js", ".jsx")):
    blobs = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fn in filenames:
            if fn.endswith(exts):
                try:
                    blobs.append((os.path.join(dirpath, fn),
                                  open(os.path.join(dirpath, fn), encoding="utf-8", errors="replace").read()))
                except Exception:
                    pass
    return blobs


# С какой стадии проверка становится применимой. Без --stage учитываются все.
STAGE_OF = {
    # стадия 0 — каркас: пакет/скрипты, strict, зоны, темы, анимации, сборка, живой рантайм
    "package.json+scripts": 0, "tsconfig strict": 0, "README.md": 0, "docs/log": 0,
    "no stubs": 0, "build exit 0": 0, "runtime: server started": 0,
    "runtime: renders (no page errors)": 0, "runtime: no console errors": 0, "runtime smoke": 0,
    "runtime: zones present (5 зон)": 0, "runtime: theme switch works": 0,
    "runtime: micro animations": 0,
    # стадия 1 — слои целиком (появляется src/data) и данные из JSON
    "layers": 1, "src/data json >=4": 1,
    "no unresolved dynamic import in bundle": 1, "data payload present in bundle": 1,
    "runtime: data reached UI": 1, "data sourced from JSON (mutation probe)": 1,
    # стадия 2 — сцена: частицы, вращение, реакция на указатель
    "runtime: canvas present": 2, "runtime: canvas sane sizes": 2,
    "runtime: canvas actually drawn": 2, "runtime: canvas content centered": 2,
    "runtime: particle count == 150": 2, "runtime: scene motion (rotation)": 2,
    "runtime: pointer affects scene": 2,
    # стадия 3 — телеметрия: живой лог + осциллограф (второй canvas)
    "runtime: telemetry log grows": 3, "runtime: second canvas (oscilloscope)": 3,
    # стадия 4 — док управления: слайдер меняет сцену
    "runtime: slider changes the scene": 4,
    # стадия 5 — звук только по жесту, аудиофайлов нет
    "no audio assets": 5, "runtime: audio by gesture": 5,
    # стадия 6 — связка инспектор↔сцена: морфинг топологий, фокус узла
    "runtime: spec morph changes scene": 6, "runtime: node focus changes scene": 6,
}


def main():
    if len(sys.argv) < 2:
        print("usage: verify.py <project_dir> [--stage N]   (без --stage — все проверки)")
        return 2
    root = os.path.abspath(sys.argv[1])
    stage = None
    for a in sys.argv[2:]:
        m = re.fullmatch(r"(?:--stage=)?(\d+)", a.strip())
        if m:
            stage = int(m.group(1))
    blobs = read_all(root)
    joined = "\n".join(t for _, t in blobs)

    def strip_comments(s):
        s = re.sub(r"/\*.*?\*/", " ", s, flags=re.S)
        s = re.sub(r"(?m)^\s*//.*$", " ", s)
        s = re.sub(r"(?m)//[^\"'\n]*$", " ", s)
        return s

    code_blobs = [(p, strip_comments(t)) for p, t in blobs if p.endswith((".ts", ".tsx", ".js", ".jsx"))]
    code_joined = "\n".join(t for _, t in code_blobs)
    results = []

    def check(name, ok, detail=""):
        results.append((name, ok, detail))

    # 1. layers
    layers = ["src/domain", "src/application", "src/infrastructure", "src/presentation", "src/data"]
    missing = [l for l in layers if not os.path.isdir(os.path.join(root, l))]
    check("layers", not missing, "missing: " + ", ".join(missing) if missing else "all present")

    # 2. package.json + scripts
    pkg_p = os.path.join(root, "package.json")
    scripts = {}
    if os.path.isfile(pkg_p):
        try:
            scripts = json.load(open(pkg_p, encoding="utf-8")).get("scripts", {})
        except Exception:
            pass
    check("package.json+scripts", os.path.isfile(pkg_p) and "dev" in scripts and "build" in scripts,
          f"scripts={list(scripts)}")

    # 3. tsconfig strict
    ts_p = os.path.join(root, "tsconfig.json")
    strict = False
    if os.path.isfile(ts_p):
        try:
            strict = bool(json.load(open(ts_p, encoding="utf-8")).get("compilerOptions", {}).get("strict"))
        except Exception:
            pass
    check("tsconfig strict", strict, "strict=true" if strict else "strict not true")

    # 4. data json
    data = glob.glob(os.path.join(root, "src/data", "*.json"))
    check("src/data json >=4", len(data) >= 4, f"{len(data)} json: {[os.path.basename(p) for p in data]}")

    # 5. dynamic import of json — must be STATICALLY ANALYZABLE (literal path).
    # A variable-path import() is left untransformed by Vite and silently fails at runtime.
    bad_imports = []
    for p, t in code_blobs:
        for i, line in enumerate(t.splitlines(), 1):
            if "import.meta" in line or not re.search(r"\bimport\s*\(", line):
                continue
            m = re.search(r"\bimport\s*\(\s*([^)]*?)\s*\)", line)
            if not m:
                continue
            arg = m.group(1).strip()
            if not (arg.startswith("'") or arg.startswith('"') or arg.startswith("`")):
                bad_imports.append(f"{os.path.relpath(p, root)}:{i} import({arg[:24]})")
    # 5-11. Поведенческие требования (зоны UI, темы, микроанимации, сцена, частицы, звук)
    # НЕ проверяются грepом по символам: всё это наблюдается в рантайме через Playwright
    # (см. блок 16, пробы смоука). Здесь остаётся только то, чего в рантайме не видно.

    # no audio assets — аудиофайлов быть не должно (звук процедурный)
    assets = []
    for ext in ("*.mp3", "*.wav", "*.ogg", "*.m4a", "*.flac"):
        assets += glob.glob(os.path.join(root, "**", ext), recursive=True)
    assets = [a for a in assets if "node_modules" not in a]
    check("no audio assets", not assets, f"{len(assets)} found" if assets else "none")

    # 12. README
    check("README.md", os.path.isfile(os.path.join(root, "README.md")))

    # 13. docs log
    log_md = os.path.isfile(os.path.join(root, "docs/log/quantum-neural-core.md"))
    log_readme = os.path.isfile(os.path.join(root, "docs/log/README.md"))
    check("docs/log", log_md and log_readme, f"log={log_md} readme={log_readme}")

    # 14. stubs scan (code files only)
    code_blobs = [(p, t) for p, t in blobs if p.endswith((".ts", ".tsx", ".js", ".jsx", ".css"))]
    stub_markers = re.compile(r"TODO|FIXME|XXX|PLACEHOLDER|not implemented|NotImplemented|raise NotImplemented", re.I)
    offenders = []
    for p, t in code_blobs:
        for i, line in enumerate(t.splitlines(), 1):
            if stub_markers.search(line):
                offenders.append(f"{os.path.relpath(p, root)}:{i}")
    check("no stubs", not offenders, f"{len(offenders)}: {offenders[:5]}")

    # 15. build + bundle integrity — behavioural, cannot be satisfied by a pattern-grep.
    if os.path.isdir(os.path.join(root, "node_modules")):
        try:
            r = subprocess.run("npm run build", cwd=root, shell=True,
                               capture_output=True, text=True, timeout=1800)
            bout = (r.stdout or "") + (r.stderr or "")
            brc = r.returncode
        except Exception as e:
            bout, brc = f"build error {e}", -1
        check("build exit 0", brc == 0, f"rc={brc}")
        dj = glob.glob(os.path.join(root, "dist", "assets", "*.js")) + glob.glob(os.path.join(root, "dist", "*.js"))
        blob = ""
        for f in dj:
            try:
                blob += open(f, encoding="utf-8", errors="replace").read()
            except Exception:
                pass
        leftover = bool(re.search(r"\bimport\([a-zA-Z_$][\w$]*\)", blob))
        check("no unresolved dynamic import in bundle", not leftover,
              "variable import() survived bundling -> data loads only by luck" if leftover else "clean")
        data_present = False
        sample_used = ""
        for jf in glob.glob(os.path.join(root, "src", "data", "*.json")):
            try:
                arr = json.load(open(jf, encoding="utf-8"))
            except Exception:
                continue
            if isinstance(arr, list) and arr and isinstance(arr[0], dict):
                for v in arr[0].values():
                    if isinstance(v, str) and len(v) >= 4:
                        sample_used = v
                        data_present = v in blob
                        break
                break
        check("data payload present in bundle", data_present,
              f"sample={sample_used!r}" if data_present
              else "no src/data payload in dist -> loader silently returned []")
        if "cannot be analyzed by Vite" in bout:
            check("no vite import-analysis warning", False, "dev/build warned on dynamic import")
        else:
            check("no vite import-analysis warning", True, "clean")

        # 16. runtime smoke via Playwright — the only signal that the app actually WORKS.
        def find_smoke(start):
            cands = [os.path.join(os.path.dirname(os.path.abspath(__file__)), "smoke.mjs")]
            d = os.path.abspath(start)
            for _ in range(5):
                cands.append(os.path.join(d, "tools", "smoke.mjs"))
                d = os.path.dirname(d)
            for c in cands:
                if os.path.isfile(c):
                    return c
            return None

        smoke = find_smoke(root)
        node = shutil.which("node")
        if node and smoke:
            import random
            port = random.randint(5300, 5999)
            env = dict(os.environ)
            env["NODE_PATH"] = os.path.join(os.path.dirname(smoke), "node_modules")
            try:
                r = subprocess.run([node, smoke, root, "--port", str(port)],
                                   capture_output=True, text=True, timeout=900, env=env)
                raw = (r.stdout or "")
                js = raw[raw.find("{"):] if "{" in raw else ""
                sm = json.loads(js) if js else {}
            except Exception as e:
                sm = {"error": str(e)[:200]}
            if "checks" in sm:
                c = sm["checks"]
                check("runtime: server started", bool(c.get("server_started")),
                      f"console_err={len(sm.get('console_errors', []))} "
                      f"page_err={len(sm.get('page_errors', []))} "
                      f"canvas={sm.get('canvas_count')} text={sm.get('body_text_len')}")
                check("runtime: renders (no page errors)",
                      bool(c.get("render")) and bool(c.get("no_page_errors")),
                      "; ".join(sm.get("page_errors", []))[:160] or "clean")
                check("runtime: no console errors", bool(c.get("no_console_errors")),
                      "; ".join(sm.get("console_errors", []))[:160] or "clean")
                check("runtime: canvas present", bool(c.get("canvas_present")),
                      f"canvas_count={sm.get('canvas_count')}")
                check("runtime: canvas sane sizes", bool(c.get("canvas_sane")),
                      str(sm.get("canvases"))[:160])
                check("runtime: canvas actually drawn", bool(c.get("canvas_drawn")),
                      str(sm.get("canvases"))[:160])
                check("runtime: canvas content centered", bool(c.get("canvas_content_centered")),
                      str(sm.get("canvases"))[:200])
                check("runtime: slider changes the scene", bool(c.get("slider_affects_scene")),
                      f"sliders={sm.get('slider_count')} changed={sm.get('slider_canvas_changed')}")
                check("runtime: telemetry log grows", bool(c.get("telemetry_log_grows")),
                      f"текст {sm.get('telemetry_text_len_1')} -> {sm.get('telemetry_text_len_2')}")
                check("runtime: particle count == 150", bool(c.get("particle_count_150")),
                      f"window.__qnc.particleCount={sm.get('particle_count')}")
                check("runtime: data reached UI", bool(c.get("data_reached_ui")),
                      f"matched={sm.get('data_matched')} candidates={len(sm.get('data_candidates', []))}")
                # --- поведенческие пробы (Playwright): наблюдаем поведение, а не ищем символы ---
                z = sm.get("zones") or {}
                check("runtime: zones present (5 зон)", bool(c.get("zones_present")),
                      f"regions={z.get('regions')} canvas={z.get('canvas')} interactive={z.get('interactive')}")
                check("runtime: theme switch works", bool(c.get("theme_switch_works")),
                      "переключение меняет вычисленный фон" if c.get("theme_switch_works")
                      else "фон страницы не изменился ни от одного контрола")
                check("runtime: micro animations", bool(c.get("micro_animations")),
                      f"элементов с живым transition/animation: {sm.get('animated_elements')}")
                check("runtime: scene motion (rotation)", bool(c.get("scene_motion")),
                      f"hash {sm.get('motion_hash')}")
                check("runtime: pointer affects scene", bool(c.get("pointer_affects_scene")),
                      f"pointer_changed={sm.get('pointer_changed')}")
                check("runtime: second canvas (oscilloscope)", bool(c.get("second_canvas_present")),
                      f"canvas_count={sm.get('canvas_count')}")
                check("runtime: audio by gesture", bool(c.get("audio_by_gesture")),
                      f"AudioContext до жеста {sm.get('audio_before_gesture')} -> после {sm.get('audio_after_gesture')}")
                check("runtime: spec morph changes scene", bool(c.get("spec_morph_changes_scene")),
                      f"spec_morph={sm.get('spec_morph')}")
                check("runtime: node focus changes scene", bool(c.get("node_focus_changes_scene")),
                      f"node_focus={sm.get('node_focus')}")
            else:
                check("runtime smoke", False, f"no result: {sm.get('error', 'unknown')}")

            # 17. mutation probe: the data shown in the UI must actually COME FROM src/data/*.json.
            # Take a value that the app currently renders, change it in the JSON, rebuild, and see
            # whether the app shows the NEW value. Inlined/hand-copied data fails this.
            matched = (sm.get("data_matched") or []) if isinstance(sm, dict) else []
            if matched:
                probe_val = matched[0]
                target = None
                for jf in glob.glob(os.path.join(root, "src", "data", "*.json")):
                    try:
                        if probe_val in open(jf, encoding="utf-8", errors="replace").read():
                            target = jf
                            break
                    except Exception:
                        pass
                if target:
                    marker = "MUTMON" + str(random.randint(1000, 9999))
                    orig = open(target, "rb").read()
                    try:
                        raw = orig.decode("utf-8")
                        open(target, "w", encoding="utf-8", newline="").write(raw.replace(probe_val, marker))
                        subprocess.run("npm run build", cwd=root, shell=True, capture_output=True, timeout=1800)
                        r2 = subprocess.run([node, smoke, root, "--port", str(port)],
                                            capture_output=True, text=True, timeout=900, env=env)
                        raw2 = r2.stdout or ""
                        sm2 = json.loads(raw2[raw2.find("{"):]) if "{" in raw2 else {}
                        seen = marker in (sm2.get("data_matched") or [])
                        check("data sourced from JSON (mutation probe)", seen,
                              f"{os.path.basename(target)}:{probe_val!r} -> {marker}; "
                              + ("app picked up the new value" if seen
                                 else "app still shows the old value -> data is inlined, not read from JSON"))
                    except Exception as e:
                        check("data sourced from JSON (mutation probe)", False, str(e)[:120])
                    finally:
                        open(target, "wb").write(orig)
                        subprocess.run("npm run build", cwd=root, shell=True, capture_output=True, timeout=1800)

    print(f"=== {root} ===" + (f"  (стадия {stage})" if stage is not None else ""))
    ok_count = applicable = skipped = 0
    for name, ok, detail in results:
        if stage is not None and STAGE_OF.get(name, 0) > stage:
            skipped += 1
            print(f"  [SKIP] {name}  (появится на стадии {STAGE_OF.get(name, 0)})")
            continue
        applicable += 1
        ok_count += 1 if ok else 0
        print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  ({detail})" if detail else ""))
    print(f"--- {ok_count}/{applicable} checks passed"
          + (f" (стадия {stage}; пропущено {skipped})" if stage is not None else "") + " ---")
    return 0 if ok_count == applicable else 1


if __name__ == "__main__":
    sys.exit(main())
