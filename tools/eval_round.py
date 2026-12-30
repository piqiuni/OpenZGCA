"""OpenZGCA round-by-round evaluation & baseline audit tool (read-only).

Measures:
  a) dist bundle sizes (entry JS/CSS gzip, campus preload JS gzip/br) and cold/warm
     startup timings against an ephemeral local server serving existing dist/.
  b) Community GLB cold/warm/conditional/range HTTP metrics and Playwright time-to-
     dataset.models==="1".
  c) Chrome CDP runtime metrics (JSHeapUsedSize, Nodes, idle rAF + WebGL draw count
     over 2s stationary, orbit drag frame times, and optional first-person walk frame times).
  d) Read-only glTF 2.0 binary inspection of key GLB assets.
  e) Multi-route console/pageerror/HTTP>=400 sweep on local and public URLs.

Never modifies .glb/.blend files, tasks.json, or runs vite build.
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import os
import re
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from pathlib import Path
from statistics import median

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
COMMUNITY_TASK_ID = "d0848cde-cfdd-4edb-8d9e-870f4cd70339"
COMMUNITY_FILE_KEY = "251d0c75-f424-421b-915d-0c491d1cff74"
COMMUNITY_GLB_PATH = f"/api/files/{COMMUNITY_TASK_ID}/{COMMUNITY_FILE_KEY}"
DEFAULT_ROUTES = [
    "#campus", "#world", "#spaces", "#tasks", "#desk",
    "#c3-dorm", "#print-hub", "#studio", "#play", "#lab",
]
GLB_TARGETS = [
    ("AS-51796306", ROOT / ".local/community/files" / COMMUNITY_TASK_ID / COMMUNITY_FILE_KEY),
    ("c3-public.glb", ROOT / "public/dorm/c3-public.glb"),
    ("meeting-c8.glb", ROOT / "public/templates/meeting-c8.glb"),
]

# ---------- Helpers ----------

def percentile(values: list[float], p: float) -> float | None:
    if not values:
        return None
    s = sorted(values)
    idx = (len(s) - 1) * (p / 100.0)
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return round(s[lo], 2)
    return round(s[lo] + (s[hi] - s[lo]) * (idx - lo), 2)


def file_sizes(path: Path) -> dict:
    raw = path.read_bytes()
    gz_path = Path(f"{path}.gz")
    br_path = Path(f"{path}.br")
    gz_bytes = gz_path.stat().st_size if gz_path.exists() else len(gzip.compress(raw, compresslevel=9))
    br_bytes = br_path.stat().st_size if br_path.exists() else None
    return {
        "file": path.name,
        "bytes": len(raw),
        "gzip_bytes": gz_bytes,
        "br_bytes": br_bytes,
        "has_precompressed_gz": gz_path.exists(),
        "has_precompressed_br": br_path.exists(),
    }


def inspect_dist_bundle() -> dict:
    dist_dir = ROOT / "dist"
    index_html = dist_dir / "index.html"
    assets_dir = dist_dir / "assets"
    if not index_html.exists():
        return {"error": "dist/index.html not found"}
    html = index_html.read_text(encoding="utf-8", errors="replace")
    result: dict = {
        "dist_assets_file_count": len(list(assets_dir.iterdir())) if assets_dir.exists() else 0,
        "has_vite_manifest": (dist_dir / ".vite" / "manifest.json").exists(),
    }

    m_entry = re.search(r'<script[^>]+type="module"[^>]+src="/(assets/index-[^"]+\.js)"', html)
    if m_entry:
        p = dist_dir / m_entry.group(1)
        if p.exists():
            result["entry_js"] = file_sizes(p)

    css_files = re.findall(r'<link[^>]+rel="stylesheet"[^>]+href="/(assets/[^"]+\.css)"', html)
    css_items = []
    for rel in css_files:
        p = dist_dir / rel
        if p.exists():
            css_items.append(file_sizes(p))
    result["entry_css_files"] = css_items
    result["entry_css_gzip_total"] = sum(i["gzip_bytes"] for i in css_items)
    result["entry_css_br_total"] = (
        sum(i["br_bytes"] for i in css_items) if css_items and all(i["br_bytes"] is not None for i in css_items) else None
    )

    # Campus critical scripts: prefer .vite/manifest.json if present, else parse index.html modulepreload list
    campus_scripts: list[str] = []
    manifest_path = dist_dir / ".vite" / "manifest.json"
    if manifest_path.exists():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            entry = manifest.get("index.html")
            scene = manifest.get("src/maps/zgca/scene.js") or next(
                (v for v in manifest.values() if v.get("name") == "scene" and v.get("isDynamicEntry")), None
            )
            explorer = manifest.get("src/view/explorer.js") or next(
                (v for v in manifest.values() if v.get("name") == "explorer" and v.get("isDynamicEntry")), None
            )
            seen: set[str] = set()
            def visit(chunk: dict | None):
                if not chunk or chunk.get("file") in seen:
                    return
                seen.add(chunk["file"])
                for key in chunk.get("imports", []):
                    visit(manifest.get(key))
            for root_chunk in (entry, explorer, scene):
                visit(root_chunk)
            campus_scripts = sorted(seen)
            result["campus_source"] = "manifest"
        except Exception as exc:
            result["manifest_error"] = str(exc)

    if not campus_scripts:
        m_preload = re.search(r"for\s*\(\s*const\s+file\s+of\s*(\[[^\]]+\])\s*\)", html)
        preload_list = json.loads(m_preload.group(1)) if m_preload else []
        if m_entry:
            preload_list = [m_entry.group(1)] + preload_list
        campus_scripts = list(dict.fromkeys(preload_list))
        result["campus_source"] = "dist_index_html_modulepreload"

    script_items = []
    missing_scripts = []
    for rel in campus_scripts:
        p = dist_dir / rel
        if p.exists():
            script_items.append(file_sizes(p))
        else:
            missing_scripts.append(rel)

    result["campus_script_count"] = len(script_items)
    result["campus_scripts"] = script_items
    result["campus_missing_scripts"] = missing_scripts
    result["campus_raw_total"] = sum(i["bytes"] for i in script_items)
    result["campus_gzip_total"] = sum(i["gzip_bytes"] for i in script_items)
    br_sum = 0
    all_br = True
    for i in script_items:
        if i["br_bytes"] is not None:
            br_sum += i["br_bytes"]
        elif i["bytes"] < 1024:
            br_sum += i["bytes"]
        else:
            all_br = False
    result["campus_br_total"] = br_sum if all_br else None
    result["budgets"] = {
        "entry_js_gzip_limit": 30 * 1024,
        "entry_css_gzip_limit": 30 * 1024,
        "campus_gzip_limit": 365 * 1024,
        "campus_br_limit": 310 * 1024,
    }
    return result


@contextmanager
def ephemeral_local_server():
    env = {**os.environ, "PORT": "0"}
    proc = subprocess.Popen(
        ["node", "server/start.js", "--mode=local"],
        cwd=ROOT,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        line = proc.stdout.readline().strip()
        if " at " not in line:
            err = proc.stderr.read() if proc.stderr else ""
            raise RuntimeError(f"Ephemeral server failed to start: {line!r} {err!r}")
        url = line.split(" at ")[-1].strip()
        if not url.startswith("http://127.0.0.1:"):
            raise RuntimeError(f"Unexpected ephemeral server URL: {url!r}")
        yield url.rstrip("/") + "/"
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


def measure_startup(pw, runs: int = 2) -> dict:
    samples: dict[str, list[dict]] = {"cold": [], "warm": []}
    violations: list[str] = []
    with ephemeral_local_server() as url:
        browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
        try:
            for r in range(runs):
                context = browser.new_context(viewport={"width": 1440, "height": 844})
                page = context.new_page()
                errors: list[str] = []
                page.on("pageerror", lambda err: errors.append(str(err)))
                for phase in ("cold", "warm"):
                    resp = page.goto(url, wait_until="commit", timeout=30000)
                    status = resp.status if resp else None
                    page.wait_for_function(
                        "performance.getEntriesByName('openzgca:campus:campus-details-ready').length > 0",
                        timeout=30000,
                    )
                    page.wait_for_selector("#viewport[data-scene=home] canvas", timeout=30000)
                    row = page.evaluate(r"""() => {
                      const resources = performance.getEntriesByType('resource')
                      const unexpected = resources
                        .filter(r => /\/assets\/(task-panels|account-dialog|claims|campus-walk|seminar)-/.test(r.name))
                        .map(r => r.name.split('/').pop())
                      const mark = key => performance.getEntriesByName('openzgca:' + key)[0]?.startTime ?? null
                      const home = mark('scene:home')
                      const cStart = mark('campus:create-start')
                      const cEnd = mark('campus:create-end')
                      const details = mark('campus:campus-details-ready')
                      const detailRes = resources.find(r => r.name.includes('/assets/siteDetails-'))
                      const scripts = resources.filter(r => home !== null && r.startTime < home && r.name.includes('/assets/') && r.name.endsWith('.js'))
                      const nav = performance.getEntriesByType('navigation')[0]
                      return {
                        entry: document.querySelector('script[type=module][src*="/assets/index-"]')?.src.split('/').pop() || null,
                        ttfb_ms: nav ? Math.round(nav.responseStart) : null,
                        creation_start_ms: cStart !== null ? Math.round(cStart) : null,
                        build_ms: (cStart !== null && cEnd !== null) ? Math.round(cEnd - cStart) : null,
                        render_ms: (home !== null && cEnd !== null) ? Math.round(home - cEnd) : null,
                        home_ms: home !== null ? Math.round(home) : null,
                        details_ms: details !== null ? Math.round(details) : null,
                        detail_after_home: Boolean(detailRes && home !== null && detailRes.startTime >= home),
                        js_transfer_bytes: scripts.reduce((sum, r) => sum + (r.transferSize || 0), 0),
                        js_decoded_bytes: scripts.reduce((sum, r) => sum + (r.decodedBodySize || 0), 0),
                        unexpected_chunks: unexpected,
                      }
                    }""")
                    row["status"] = status
                    row["page_errors"] = list(errors)
                    row["run"] = r + 1
                    errors.clear()
                    if row["unexpected_chunks"]:
                        violations.append(f"{phase} run {r+1}: unexpected chunks {row['unexpected_chunks']}")
                    if not row["detail_after_home"]:
                        violations.append(f"{phase} run {r+1}: siteDetails started before home")
                    if phase == "cold" and row["js_transfer_bytes"] > 320 * 1024:
                        violations.append(f"cold run {r+1}: js_transfer_bytes {row['js_transfer_bytes']} > 327680")
                    if phase == "warm" and row["js_transfer_bytes"] != 0:
                        violations.append(f"warm run {r+1}: js_transfer_bytes {row['js_transfer_bytes']} != 0")
                    samples[phase].append(row)
                context.close()
        finally:
            browser.close()

    numeric_keys = [
        "ttfb_ms", "creation_start_ms", "build_ms", "render_ms",
        "home_ms", "details_ms", "js_transfer_bytes", "js_decoded_bytes",
    ]
    medians = {}
    for phase, rows in samples.items():
        medians[phase] = {
            k: median(r[k] for r in rows if r[k] is not None)
            for k in numeric_keys if any(r[k] is not None for r in rows)
        }
    return {"runs": runs, "medians": medians, "samples": samples, "violations": violations}


# ---------- HTTP & Community GLB ----------

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def http_probe(url: str, extra_headers: dict[str, str] | None = None, timeout: float = 30.0) -> dict:
    headers = {"Accept-Encoding": "br, gzip", "User-Agent": "OpenZGCA-eval/1.0"}
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, headers=headers, method="GET")
    opener = urllib.request.build_opener(_NoRedirect)
    t0 = time.perf_counter()
    try:
        with opener.open(req, timeout=timeout) as resp:
            raw = resp.read()
            elapsed = (time.perf_counter() - t0) * 1000
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            status = resp.status
    except urllib.error.HTTPError as err:
        raw = err.read() if err.fp else b""
        elapsed = (time.perf_counter() - t0) * 1000
        hdrs = {k.lower(): v for k, v in err.headers.items()} if err.headers else {}
        status = err.code
    except Exception as exc:
        return {"url": url, "error": f"{type(exc).__name__}: {exc}", "elapsed_ms": round((time.perf_counter() - t0) * 1000, 1)}

    return {
        "url": url,
        "status": status,
        "elapsed_ms": round(elapsed, 1),
        "transfer_bytes": len(raw),
        "content_type": hdrs.get("content-type"),
        "content_encoding": hdrs.get("content-encoding"),
        "cache_control": hdrs.get("cache-control"),
        "etag": hdrs.get("etag"),
        "accept_ranges": hdrs.get("accept-ranges"),
        "content_range": hdrs.get("content-range"),
        "content_length": hdrs.get("content-length"),
        "content_disposition": hdrs.get("content-disposition"),
        "vary": hdrs.get("vary"),
    }


def measure_time_to_models(browser, url: str, timeout_ms: int = 30000) -> dict:
    context = browser.new_context(viewport={"width": 1440, "height": 844})
    page = context.new_page()
    errors: list[str] = []
    http_errors: list[dict] = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("response", lambda resp: http_errors.append({"status": resp.status, "url": resp.url}) if resp.status >= 400 else None)
    t0 = time.perf_counter()
    try:
        resp = page.goto(url, wait_until="commit", timeout=timeout_ms)
        nav_status = resp.status if resp else None
        page.wait_for_selector("#viewport[data-scene=home] canvas", timeout=timeout_ms)
        home_elapsed = round((time.perf_counter() - t0) * 1000, 1)
        models_elapsed = None
        models_attr = None
        try:
            page.wait_for_function(
                "document.querySelector('#viewport')?.dataset.models === '1'",
                timeout=max(5000, timeout_ms - int(home_elapsed)),
            )
            models_elapsed = round((time.perf_counter() - t0) * 1000, 1)
            models_attr = "1"
        except Exception as exc:
            models_attr = page.evaluate("() => document.querySelector('#viewport')?.dataset.models ?? null")
            errors.append(f"wait_for_models: {exc.__class__.__name__}")
        res_info = page.evaluate(r"""(needle) => {
          const r = performance.getEntriesByType('resource').find(e => e.name.includes(needle))
          if (!r) return null
          return {
            name: r.name,
            start_ms: Math.round(r.startTime),
            duration_ms: Math.round(r.duration),
            response_end_ms: Math.round(r.responseEnd),
            transfer_bytes: r.transferSize,
            encoded_bytes: r.encodedBodySize,
            decoded_bytes: r.decodedBodySize,
          }
        }""", COMMUNITY_FILE_KEY)
        return {
            "url": url,
            "nav_status": nav_status,
            "home_canvas_ms": home_elapsed,
            "time_to_models_ms": models_elapsed,
            "dataset_models": models_attr,
            "glb_resource_timing": res_info,
            "http_errors": http_errors,
            "page_errors": errors,
        }
    except Exception as exc:
        return {"url": url, "error": f"{type(exc).__name__}: {exc}", "http_errors": http_errors, "page_errors": errors}
    finally:
        context.close()


def measure_community_glb(pw, base_url: str, public_url: str | None) -> dict:
    targets = [("local", base_url)]
    if public_url:
        targets.append(("public", public_url))

    out = {}
    browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
    try:
        for label, origin in targets:
            glb_url = origin.rstrip("/") + COMMUNITY_GLB_PATH
            cold = http_probe(glb_url)
            warm = http_probe(glb_url)
            cond = http_probe(glb_url, {"If-None-Match": cold["etag"]}) if cold.get("etag") else None
            rng = http_probe(glb_url, {"Range": "bytes=0-63"})
            page_timing = measure_time_to_models(browser, origin.rstrip("/") + "/")
            out[label] = {
                "cold": cold,
                "warm": warm,
                "conditional_if_none_match": cond,
                "range_0_63": rng,
                "playwright": page_timing,
            }
    finally:
        browser.close()
    return out


# ---------- Runtime CDP ----------

HOOK_SCRIPT = r"""
(() => {
  const state = {
    rafTotal: 0,
    drawTotal: 0,
    rafTimes: [],
    recordRaf: false,
  };
  const origRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = function(cb) {
    return origRaf((ts) => {
      state.rafTotal++;
      if (state.recordRaf) state.rafTimes.push(performance.now());
      return cb(ts);
    });
  };
  function wrapDraw(proto, name) {
    if (!proto || !proto[name]) return;
    const orig = proto[name];
    proto[name] = function(...args) {
      state.drawTotal++;
      return orig.apply(this, args);
    };
  }
  for (const ctor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!ctor) continue;
    wrapDraw(ctor.prototype, 'drawElements');
    wrapDraw(ctor.prototype, 'drawArrays');
    wrapDraw(ctor.prototype, 'drawElementsInstanced');
    wrapDraw(ctor.prototype, 'drawArraysInstanced');
  }
  window.__evalPerf = state;
})();
"""


def measure_runtime_target(browser, url: str) -> dict:
    context = browser.new_context(viewport={"width": 1440, "height": 844})
    context.add_init_script(HOOK_SCRIPT)
    page = context.new_page()
    cdp = context.new_cdp_session(page)
    cdp.send("Performance.enable")
    try:
        page.goto(url, wait_until="commit", timeout=30000)
        page.wait_for_selector("#viewport[data-scene=home] canvas", timeout=30000)
        try:
            page.wait_for_function(
                "document.querySelector('#viewport')?.dataset.models === '1' || "
                "performance.getEntriesByName('openzgca:campus:campus-details-ready').length > 0",
                timeout=20000,
            )
        except Exception:
            pass
        # Let initial scene & transitions settle
        page.wait_for_timeout(2000)

        # CDP metrics
        raw_metrics = cdp.send("Performance.getMetrics").get("metrics", [])
        m_map = {m["name"]: m["value"] for m in raw_metrics}
        heap_used = int(m_map.get("JSHeapUsedSize", 0))
        heap_total = int(m_map.get("JSHeapTotalSize", 0))
        dom_nodes = int(m_map.get("Nodes", 0))

        # Idle 2s stationary observation (both hooked rAF callbacks and WebGL draw calls)
        idle = page.evaluate(r"""() => new Promise(resolve => {
          const s = window.__evalPerf;
          const r0 = s.rafTotal;
          const d0 = s.drawTotal;
          s.rafTimes = [];
          s.recordRaf = true;
          const t0 = performance.now();
          setTimeout(() => {
            s.recordRaf = false;
            const elapsed = performance.now() - t0;
            const times = s.rafTimes.slice();
            const deltas = [];
            for (let i = 1; i < times.length; i++) deltas.push(times[i] - times[i - 1]);
            resolve({
              elapsed_ms: Math.round(elapsed),
              raf_callbacks_2s: s.rafTotal - r0,
              webgl_draws_2s: s.drawTotal - d0,
              raf_deltas_ms: deltas,
            });
          }, 2000);
        })""")
        idle_summary = {
            "elapsed_ms": idle["elapsed_ms"],
            "raf_callbacks_2s": idle["raf_callbacks_2s"],
            "webgl_draws_2s": idle["webgl_draws_2s"],
            "raf_avg_ms": round(sum(idle["raf_deltas_ms"]) / len(idle["raf_deltas_ms"]), 2) if idle["raf_deltas_ms"] else None,
            "raf_p95_ms": percentile(idle["raf_deltas_ms"], 95),
            "still_rendering_while_idle": idle["webgl_draws_2s"] > 2,
        }

        # Orbit drag frame time measurement
        box = page.locator("#viewport canvas").first.bounding_box()
        drag_result = None
        if box:
            cx = box["x"] + box["width"] * 0.5
            cy = box["y"] + box["height"] * 0.5
            page.evaluate("() => { const s = window.__evalPerf; s._d0 = s.drawTotal; s._r0 = s.rafTotal; s.rafTimes = []; s.recordRaf = true; }")
            t_drag0 = time.perf_counter()
            page.mouse.move(cx, cy)
            page.mouse.down()
            steps = 24
            for i in range(1, steps + 1):
                page.mouse.move(cx + i * 10, cy + (3 if i % 2 == 0 else -3), steps=1)
                page.wait_for_timeout(16)
            page.mouse.up()
            # wait briefly for OrbitControls damping frames to drain
            page.wait_for_timeout(200)
            drag_elapsed = round((time.perf_counter() - t_drag0) * 1000, 1)
            drag_raw = page.evaluate("""() => {
              const s = window.__evalPerf;
              s.recordRaf = false;
              const deltas = [];
              for (let i = 1; i < s.rafTimes.length; i++) deltas.push(s.rafTimes[i] - s.rafTimes[i - 1]);
              return {
                raf_calls: s.rafTotal - s._r0,
                webgl_draws: s.drawTotal - s._d0,
                deltas,
              };
            }""")
            deltas = drag_raw["deltas"]
            drag_result = {
                "steps": steps,
                "elapsed_ms": drag_elapsed,
                "raf_calls": drag_raw["raf_calls"],
                "webgl_draws": drag_raw["webgl_draws"],
                "frame_avg_ms": round(sum(deltas) / len(deltas), 2) if deltas else None,
                "frame_p95_ms": percentile(deltas, 95),
                "frame_max_ms": round(max(deltas), 2) if deltas else None,
            }

        # Walk frame time measurement (best effort)
        walk_result = None
        try:
            fp_btn = page.locator("#firstPerson")
            if fp_btn.count() > 0 and fp_btn.is_visible() and fp_btn.is_enabled():
                fp_btn.click(timeout=5000)
                page.wait_for_timeout(1500)
                pressed = fp_btn.get_attribute("aria-pressed")
                mode = page.evaluate("() => document.querySelector('#viewport')?.dataset.mode || null")
                if pressed == "true" or mode == "walk":
                    page.evaluate("() => { const s = window.__evalPerf; s._d0 = s.drawTotal; s._r0 = s.rafTotal; s.rafTimes = []; s.recordRaf = true; }")
                    page.keyboard.down("KeyW")
                    page.wait_for_timeout(1200)
                    page.keyboard.up("KeyW")
                    page.wait_for_timeout(150)
                    w_raw = page.evaluate("""() => {
                      const s = window.__evalPerf;
                      s.recordRaf = false;
                      const deltas = [];
                      for (let i = 1; i < s.rafTimes.length; i++) deltas.push(s.rafTimes[i] - s.rafTimes[i - 1]);
                      return { raf_calls: s.rafTotal - s._r0, webgl_draws: s.drawTotal - s._d0, deltas };
                    }""")
                    deltas = w_raw["deltas"]
                    walk_result = {
                        "entered_walk": True,
                        "aria_pressed": pressed,
                        "viewport_mode": mode,
                        "raf_calls": w_raw["raf_calls"],
                        "webgl_draws": w_raw["webgl_draws"],
                        "frame_avg_ms": round(sum(deltas) / len(deltas), 2) if deltas else None,
                        "frame_p95_ms": percentile(deltas, 95),
                        "frame_max_ms": round(max(deltas), 2) if deltas else None,
                    }
                    page.keyboard.press("Escape")
                else:
                    walk_result = {"entered_walk": False, "aria_pressed": pressed, "viewport_mode": mode}
            else:
                walk_result = {"entered_walk": False, "reason": "#firstPerson not visible/enabled"}
        except Exception as exc:
            walk_result = {"entered_walk": False, "error": f"{type(exc).__name__}: {exc}"}

        meta = page.evaluate("""() => {
          const vp = document.querySelector('#viewport');
          return {
            dataset_scene: vp?.dataset.scene ?? null,
            dataset_models: vp?.dataset.models ?? null,
            draw_total: window.__evalPerf?.drawTotal ?? null,
          };
        }""")
        return {
            "url": url,
            "js_heap_used_bytes": heap_used,
            "js_heap_used_mb": round(heap_used / (1024 * 1024), 2),
            "js_heap_total_bytes": heap_total,
            "dom_nodes": dom_nodes,
            "viewport_state": meta,
            "idle_2s": idle_summary,
            "orbit_drag": drag_result,
            "walk": walk_result,
        }
    except Exception as exc:
        return {"url": url, "error": f"{type(exc).__name__}: {exc}"}
    finally:
        context.close()


def measure_runtime_cdp(pw, base_url: str, public_url: str | None) -> dict:
    targets = [("local", base_url.rstrip("/") + "/")]
    if public_url:
        targets.append(("public", public_url.rstrip("/") + "/"))
    out = {}
    browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
    try:
        for label, url in targets:
            out[label] = measure_runtime_target(browser, url)
    finally:
        browser.close()
    return out


# ---------- Read-only GLB Inspection ----------

def _mat4_identity() -> list[float]:
    return [
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        0.0, 0.0, 0.0, 1.0,
    ]


def _mat4_mul(a: list[float], b: list[float]) -> list[float]:
    # Column-major (glTF convention): out = a * b
    out = [0.0] * 16
    for col in range(4):
        for row in range(4):
            out[col * 4 + row] = sum(a[k * 4 + row] * b[col * 4 + k] for k in range(4))
    return out


def _node_local_matrix(node: dict) -> list[float]:
    if "matrix" in node:
        return list(node["matrix"])
    tx, ty, tz = node.get("translation", [0.0, 0.0, 0.0])
    qx, qy, qz, qw = node.get("rotation", [0.0, 0.0, 0.0, 1.0])
    sx, sy, sz = node.get("scale", [1.0, 1.0, 1.0])
    x2, y2, z2 = qx + qx, qy + qy, qz + qz
    xx, xy, xz = qx * x2, qx * y2, qx * z2
    yy, yz, zz = qy * y2, qy * z2, qz * z2
    wx, wy, wz = qw * x2, qw * y2, qw * z2
    return [
        (1.0 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0.0,
        (xy - wz) * sy, (1.0 - (xx + zz)) * sy, (yz + wx) * sy, 0.0,
        (xz + wy) * sz, (yz - wx) * sz, (1.0 - (xx + yy)) * sz, 0.0,
        tx, ty, tz, 1.0,
    ]


def _transform_point(m: list[float], p: tuple[float, float, float]) -> tuple[float, float, float]:
    x, y, z = p
    return (
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
    )


def _accessor_min_max(gltf: dict, bin_data: bytes, acc_idx: int) -> tuple[list[float], list[float]] | None:
    accessors = gltf.get("accessors", [])
    if acc_idx < 0 or acc_idx >= len(accessors):
        return None
    acc = accessors[acc_idx]
    if "min" in acc and "max" in acc:
        return list(acc["min"]), list(acc["max"])
    # Fallback: read FLOAT VEC3 from uncompressed bufferView
    if acc.get("componentType") != 5126 or acc.get("type") != "VEC3":
        return None
    bv_idx = acc.get("bufferView")
    if bv_idx is None:
        return None
    bv = gltf.get("bufferViews", [])[bv_idx]
    if bv.get("extensions", {}).get("EXT_meshopt_compression"):
        return None
    offset = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = bv.get("byteStride", 12)
    count = acc.get("count", 0)
    if count <= 0 or offset + (count - 1) * stride + 12 > len(bin_data):
        return None
    mins = [float("inf")] * 3
    maxs = [float("-inf")] * 3
    for i in range(count):
        x, y, z = struct.unpack_from("<fff", bin_data, offset + i * stride)
        if x < mins[0]: mins[0] = x
        if y < mins[1]: mins[1] = y
        if z < mins[2]: mins[2] = z
        if x > maxs[0]: maxs[0] = x
        if y > maxs[1]: maxs[1] = y
        if z > maxs[2]: maxs[2] = z
    return mins, maxs


def inspect_glb_file(label: str, path: Path) -> dict:
    if not path.exists():
        return {"label": label, "path": str(path), "error": "file not found"}
    data = path.read_bytes()
    if len(data) < 20:
        return {"label": label, "path": str(path), "error": "file too short"}
    magic, version, total_len = struct.unpack_from("<III", data, 0)
    if magic != 0x46546C67 or version != 2:
        return {"label": label, "path": str(path), "error": f"invalid glb header magic={magic:#x} ver={version}"}

    pos = 12
    gltf_json = None
    bin_data = b""
    while pos + 8 <= len(data):
        chunk_len, chunk_type = struct.unpack_from("<II", data, pos)
        pos += 8
        chunk = data[pos:pos + chunk_len]
        pos += chunk_len
        if chunk_type == 0x4E4F534A:  # JSON
            gltf_json = json.loads(chunk.decode("utf-8"))
        elif chunk_type == 0x004E4942:  # BIN
            bin_data = chunk
    if gltf_json is None:
        return {"label": label, "path": str(path), "error": "missing JSON chunk"}

    nodes = gltf_json.get("nodes", [])
    meshes = gltf_json.get("meshes", [])
    materials = gltf_json.get("materials", [])
    textures = gltf_json.get("textures", [])
    images = gltf_json.get("images", [])
    scenes = gltf_json.get("scenes", [])

    prim_count = sum(len(m.get("primitives", [])) for m in meshes)
    missing_normals = 0
    for m in meshes:
        for prim in m.get("primitives", []):
            if "NORMAL" not in prim.get("attributes", {}):
                missing_normals += 1

    # Materials: metallic & alphaMode
    metallic_explicit_gt0 = []
    metallic_effective_gt0 = 0
    double_sided_count = 0
    alpha_breakdown: dict[str, int] = {"OPAQUE": 0, "MASK": 0, "BLEND": 0}
    non_opaque_materials = []
    for idx, mat in enumerate(materials):
        pbr = mat.get("pbrMetallicRoughness", {})
        has_explicit = "metallicFactor" in pbr
        eff_metal = pbr.get("metallicFactor", 1.0)
        rough = pbr.get("roughnessFactor", 1.0)
        if eff_metal > 0:
            metallic_effective_gt0 += 1
        if has_explicit and pbr["metallicFactor"] > 0:
            metallic_explicit_gt0.append({
                "index": idx,
                "name": mat.get("name", f"mat_{idx}"),
                "metallicFactor": pbr["metallicFactor"],
                "roughnessFactor": rough,
            })
        elif not has_explicit and eff_metal > 0:
            # Per glTF 2.0 spec, omitted metallicFactor defaults to 1.0!
            pass
        if mat.get("doubleSided"):
            double_sided_count += 1
        alpha_mode = mat.get("alphaMode", "OPAQUE")
        alpha_breakdown[alpha_mode] = alpha_breakdown.get(alpha_mode, 0) + 1
        if alpha_mode != "OPAQUE":
            non_opaque_materials.append({
                "index": idx,
                "name": mat.get("name", f"mat_{idx}"),
                "alphaMode": alpha_mode,
                "alphaCutoff": mat.get("alphaCutoff"),
            })

    # Compute world matrices via scene roots (and fallback for orphan nodes)
    world_mats: dict[int, list[float]] = {}
    def walk(node_idx: int, parent_mat: list[float]):
        if node_idx < 0 or node_idx >= len(nodes) or node_idx in world_mats:
            return
        node = nodes[node_idx]
        wm = _mat4_mul(parent_mat, _node_local_matrix(node))
        world_mats[node_idx] = wm
        for child_idx in node.get("children", []):
            walk(child_idx, wm)

    for sc in scenes:
        for root_idx in sc.get("nodes", []):
            walk(root_idx, _mat4_identity())
    for i in range(len(nodes)):
        if i not in world_mats:
            walk(i, _mat4_identity())

    # Thin flat horizontal meshes: height dy < 0.04m near ground y in [-0.05, 0.35]
    thin_flat = []
    for n_idx, node in enumerate(nodes):
        m_idx = node.get("mesh")
        if m_idx is None or m_idx >= len(meshes):
            continue
        mesh = meshes[m_idx]
        wm = world_mats[n_idx]
        xs, ys, zs = [], [], []
        mat_names = set()
        for prim in mesh.get("primitives", []):
            if "material" in prim and prim["material"] < len(materials):
                mat_names.add(materials[prim["material"]].get("name", f"mat_{prim['material']}"))
            pos_acc = prim.get("attributes", {}).get("POSITION")
            if pos_acc is None:
                continue
            mm = _accessor_min_max(gltf_json, bin_data, pos_acc)
            if not mm:
                continue
            lo, hi = mm
            for cx in (lo[0], hi[0]):
                for cy in (lo[1], hi[1]):
                    for cz in (lo[2], hi[2]):
                        tx, ty, tz = _transform_point(wm, (cx, cy, cz))
                        xs.append(tx); ys.append(ty); zs.append(tz)
        if not xs:
            continue
        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        min_z, max_z = min(zs), max(zs)
        dx, dy, dz = max_x - min_x, max_y - min_y, max_z - min_z
        near_ground = (min_y >= -0.05 and max_y <= 0.35) or (-0.05 <= min_y <= 0.35 and dy < 0.04)
        if dy < 0.04 and near_ground and max(dx, dz) >= 0.2:
            thin_flat.append({
                "node_index": n_idx,
                "node_name": node.get("name", ""),
                "mesh_name": mesh.get("name", ""),
                "materials": sorted(mat_names),
                "min_y": round(min_y, 4),
                "max_y": round(max_y, 4),
                "dx": round(dx, 3),
                "dy": round(dy, 4),
                "dz": round(dz, 3),
            })
    thin_flat.sort(key=lambda item: (item["min_y"], -(item["dx"] * item["dz"])))

    node_names = [n.get("name", "") for n in nodes]
    boom_matches = [name for name in node_names if "boom" in name.lower()]
    extras_schema = gltf_json.get("asset", {}).get("extras", {})
    scene_extras = scenes[0].get("extras", {}) if scenes else {}

    return {
        "label": label,
        "path": str(path.relative_to(ROOT)).replace("\\", "/"),
        "file_bytes": len(data),
        "glb_total_length": total_len,
        "sha256_16": hashlib.sha256(data).hexdigest()[:16],
        "extensions_used": gltf_json.get("extensionsUsed", []),
        "extensions_required": gltf_json.get("extensionsRequired", []),
        "node_count": len(nodes),
        "mesh_count": len(meshes),
        "primitive_count": prim_count,
        "missing_normal_primitives": missing_normals,
        "material_count": len(materials),
        "texture_count": len(textures),
        "image_count": len(images),
        "metallic_explicit_gt0_count": len(metallic_explicit_gt0),
        "metallic_effective_gt0_count": metallic_effective_gt0,
        "metallic_explicit_gt0_sample": metallic_explicit_gt0[:20],
        "double_sided_material_count": double_sided_count,
        "alpha_mode_breakdown": alpha_breakdown,
        "non_opaque_materials": non_opaque_materials[:20],
        "thin_flat_horizontal_count": len(thin_flat),
        "thin_flat_horizontal_sample": thin_flat[:25],
        "interaction_nodes": {
            "Boom_C9_exists": "Boom_C9" in node_names,
            "Boom_C5_exists": "Boom_C5" in node_names,
            "boom_substring_matches": boom_matches,
            "asset_extras_keys": list(extras_schema.keys()) if isinstance(extras_schema, dict) else [],
            "scene_extras_keys": list(scene_extras.keys()) if isinstance(scene_extras, dict) else [],
        },
    }


def inspect_all_glbs() -> list[dict]:
    return [inspect_glb_file(label, path) for label, path in GLB_TARGETS]


# ---------- Multi-route Sweep ----------

def sweep_target(browser, origin: str, routes: list[str]) -> list[dict]:
    rows = []
    origin_clean = origin.rstrip("/")
    for route in routes:
        url = f"{origin_clean}/{route}"
        context = browser.new_context(viewport={"width": 1440, "height": 844})
        page = context.new_page()
        console_errors: list[str] = []
        console_warnings = 0
        page_errors: list[str] = []
        http_errors: list[dict] = []
        failed_requests: list[dict] = []

        def on_console(msg):
            nonlocal console_warnings
            if msg.type == "error":
                console_errors.append(msg.text[:300])
            elif msg.type == "warning":
                console_warnings += 1

        page.on("console", on_console)
        page.on("pageerror", lambda err: page_errors.append(str(err)[:300]))
        page.on("response", lambda resp: http_errors.append({
            "status": resp.status,
            "method": resp.request.method,
            "url": resp.url[:200],
        }) if resp.status >= 400 else None)
        page.on("requestfailed", lambda req: failed_requests.append({
            "url": req.url[:200],
            "failure": str(req.failure),
        }) if req.failure and "ERR_ABORTED" not in str(req.failure) else None)

        t0 = time.perf_counter()
        nav_status = None
        nav_error = None
        try:
            resp = page.goto(url, wait_until="domcontentloaded", timeout=25000)
            nav_status = resp.status if resp else None
            try:
                page.wait_for_load_state("networkidle", timeout=8000)
            except Exception:
                pass
            page.wait_for_timeout(1500)
            state = page.evaluate("""() => {
              const vp = document.querySelector('#viewport');
              const fp = document.querySelector('#featurePage');
              return {
                hash: location.hash,
                viewport_scene: vp?.dataset.scene ?? null,
                viewport_models: vp?.dataset.models ?? null,
                has_canvas: Boolean(document.querySelector('#viewport canvas')),
                feature_page_visible: Boolean(fp && !fp.hidden),
                atlas_visible: Boolean(document.querySelector('#atlas') && !document.querySelector('#atlas').hidden),
                panel_visible: Boolean(document.querySelector('#panel') && !document.querySelector('#panel').hidden),
                body_text_len: (document.body?.innerText || '').trim().length,
              };
            }""")
        except Exception as exc:
            nav_error = f"{type(exc).__name__}: {exc}"
            state = {}
        elapsed = round((time.perf_counter() - t0) * 1000, 1)
        context.close()
        rows.append({
            "route": route,
            "url": url,
            "nav_status": nav_status,
            "nav_error": nav_error,
            "elapsed_ms": elapsed,
            "console_error_count": len(console_errors),
            "console_errors": console_errors[:10],
            "console_warning_count": console_warnings,
            "page_error_count": len(page_errors),
            "page_errors": page_errors[:10],
            "http_error_count": len(http_errors),
            "http_errors": http_errors[:15],
            "failed_requests": failed_requests[:10],
            "state": state,
        })
    return rows


def sweep_all_routes(pw, base_url: str, public_url: str | None, routes: list[str]) -> dict:
    targets = [("local", base_url)]
    if public_url:
        targets.append(("public", public_url))
    out = {}
    browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
    try:
        for label, origin in targets:
            out[label] = sweep_target(browser, origin, routes)
    finally:
        browser.close()
    return out


# ---------- CLI ----------

def parse_routes(raw: str | None) -> list[str]:
    if not raw:
        return list(DEFAULT_ROUTES)
    items = [p.strip() for p in re.split(r"[,\s]+", raw) if p.strip()]
    return [p if p.startswith("#") else f"#{p}" for p in items]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--label", default="R01")
    parser.add_argument("--out", help="Output JSON path (omit to print JSON to stdout)")
    parser.add_argument("--base-url", default="http://127.0.0.1:4188")
    parser.add_argument("--public-url", default="https://openzgca.resha.top")
    parser.add_argument("--skip-public", action="store_true")
    parser.add_argument("--skip-startup", action="store_true")
    parser.add_argument("--routes", help="Comma-separated hash routes")
    parser.add_argument("--runs", type=int, default=2, help="Cold/warm startup runs")
    args = parser.parse_args()

    public_url = None if args.skip_public else args.public_url
    routes = parse_routes(args.routes)

    report: dict = {
        "label": args.label,
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "base_url": args.base_url,
        "public_url": public_url,
        "routes": routes,
    }

    print(f"[{args.label}] Inspecting dist bundle...", file=sys.stderr, flush=True)
    report["bundle"] = inspect_dist_bundle()

    print(f"[{args.label}] Inspecting GLBs (read-only)...", file=sys.stderr, flush=True)
    report["glb_inspect"] = inspect_all_glbs()

    with sync_playwright() as pw:
        if not args.skip_startup:
            print(f"[{args.label}] Measuring cold/warm startup ({args.runs} runs)...", file=sys.stderr, flush=True)
            report["startup"] = measure_startup(pw, runs=max(1, args.runs))
        else:
            report["startup"] = {"skipped": True}

        print(f"[{args.label}] Probing community GLB...", file=sys.stderr, flush=True)
        report["community_glb"] = measure_community_glb(pw, args.base_url, public_url)

        print(f"[{args.label}] Measuring Chrome CDP runtime metrics...", file=sys.stderr, flush=True)
        report["runtime_cdp"] = measure_runtime_cdp(pw, args.base_url, public_url)

        print(f"[{args.label}] Sweeping {len(routes)} routes...", file=sys.stderr, flush=True)
        report["routes_sweep"] = sweep_all_routes(pw, args.base_url, public_url, routes)

    payload = json.dumps(report, indent=2, ensure_ascii=False)
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(payload, encoding="utf-8")
        print(f"[{args.label}] Wrote {out_path} ({len(payload)} bytes)", file=sys.stderr, flush=True)
    else:
        print(payload)


if __name__ == "__main__":
    main()
