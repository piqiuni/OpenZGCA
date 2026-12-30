"""Incremental bidirectional SSH sync for OpenZGCA OpenUSD bundles.

Uses local OpenSSH (`ssh`) + `tar` (no rsync dependency required on Windows) with:
- Three-way SHA-256 conflict detection against sync_state.json
- Hard protection for remote `layers/sim_overrides.usda` (academic simulation layer)
- --dry-run preview support
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Dict, List, Optional


PROTECTED_ON_PUSH = {"layers/sim_overrides.usda"}
STATE_FILE = ".sync_state.json"


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _scan_local(bundle: Path) -> Dict[str, str]:
    out = {}
    for p in sorted(bundle.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(bundle).as_posix()
        if rel == STATE_FILE:
            continue
        out[rel] = _sha256_file(p)
    return out


def _ssh_base(host: str, port: Optional[int]) -> List[str]:
    cmd = ["ssh", "-o", "BatchMode=yes"]
    if port is not None:
        cmd.extend(["-p", str(port)])
    cmd.append(host)
    return cmd


def _scan_remote(host: str, remote_dir: str, port: Optional[int] = None) -> Dict[str, str]:
    py_snippet = (
        "import hashlib, json, pathlib\n"
        f"root = pathlib.Path({remote_dir!r})\n"
        "res = {}\n"
        "if root.exists():\n"
        "    for p in sorted(root.rglob('*')):\n"
        "        if p.is_file() and p.name != '.sync_state.json':\n"
        "            h = hashlib.sha256()\n"
        "            with p.open('rb') as f:\n"
        "                for chunk in iter(lambda: f.read(1 << 20), b''):\n"
        "                    h.update(chunk)\n"
        "            res[p.relative_to(root).as_posix()] = h.hexdigest()\n"
        "print(json.dumps(res))\n"
    )
    cmd = _ssh_base(host, port) + ["python3 -"]
    res = subprocess.run(cmd, input=py_snippet, check=False, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"Remote scan failed (rc={res.returncode}):\n{res.stderr}\n{res.stdout}")
    return json.loads(res.stdout.strip() or "{}")


def _plan_sync(
    local_hashes: Dict[str, str],
    remote_hashes: Dict[str, str],
    base_hashes: Dict[str, str],
    direction: str,
) -> tuple[List[str], List[str], List[str]]:
    all_keys = sorted(set(local_hashes) | set(remote_hashes))
    to_transfer: List[str] = []
    skipped_protected: List[str] = []
    conflicts: List[str] = []

    for k in all_keys:
        lh = local_hashes.get(k)
        rh = remote_hashes.get(k)
        bh = base_hashes.get(k)
        if lh == rh:
            continue
        if direction == "push" and k in PROTECTED_ON_PUSH and rh is not None:
            skipped_protected.append(k)
            continue
        if direction == "push":
            if lh is None:
                continue  # Never auto-delete remote files
            if bh is not None and rh is not None and rh != bh and lh != bh:
                conflicts.append(k)
            elif bh is not None and rh is not None and lh == bh and rh != bh:
                continue  # Remote-only change; do not clobber with stale local copy
            else:
                to_transfer.append(k)
        else:  # pull
            if rh is None:
                continue
            if bh is not None and lh is not None and lh != bh and rh != bh:
                conflicts.append(k)
            elif bh is not None and lh is not None and rh == bh and lh != bh:
                continue  # Local-only change; do not clobber with stale remote copy
            else:
                to_transfer.append(k)
    return to_transfer, skipped_protected, conflicts


def _transfer_push(bundle: Path, host: str, remote_dir: str, files: List[str], port: Optional[int]):
    # Ensure remote directory exists, then stream tar over ssh using -T file list (avoids argv limits).
    subprocess.run(_ssh_base(host, port) + [f"mkdir -p {shlex.quote(remote_dir)}"], check=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", delete=False, suffix=".lst") as tf:
        tf.write("\n".join(files) + "\n")
        list_path = tf.name
    try:
        tar_cmd = ["tar", "-C", str(bundle), "-T", list_path, "-cf", "-"]
        ssh_cmd = _ssh_base(host, port) + [f"tar -C {shlex.quote(remote_dir)} -xf -"]
        t_proc = subprocess.Popen(tar_cmd, stdout=subprocess.PIPE)
        s_proc = subprocess.Popen(ssh_cmd, stdin=t_proc.stdout)
        assert t_proc.stdout is not None
        t_proc.stdout.close()
        rc_s = s_proc.wait()
        rc_t = t_proc.wait()
        if rc_t != 0 or rc_s != 0:
            raise RuntimeError(f"Push transfer failed (tar={rc_t}, ssh={rc_s})")
    finally:
        Path(list_path).unlink(missing_ok=True)


def _transfer_pull(bundle: Path, host: str, remote_dir: str, files: List[str], port: Optional[int]):
    bundle.mkdir(parents=True, exist_ok=True)
    quoted_files = " ".join(shlex.quote(f) for f in files)
    ssh_cmd = _ssh_base(host, port) + [f"tar -C {shlex.quote(remote_dir)} -cf - {quoted_files}"]
    tar_cmd = ["tar", "-C", str(bundle), "-xf", "-"]
    s_proc = subprocess.Popen(ssh_cmd, stdout=subprocess.PIPE)
    t_proc = subprocess.Popen(tar_cmd, stdin=s_proc.stdout)
    assert s_proc.stdout is not None
    s_proc.stdout.close()
    rc_t = t_proc.wait()
    rc_s = s_proc.wait()
    if rc_s != 0 or rc_t != 0:
        raise RuntimeError(f"Pull transfer failed (ssh={rc_s}, tar={rc_t})")


def main():
    parser = argparse.ArgumentParser(description="SSH incremental sync for OpenZGCA OpenUSD bundles.")
    parser.add_argument("--source", default=".local/usd-export/openzgca_usd", help="Local bundle directory.")
    parser.add_argument("--target", required=True, help="Remote spec: user@host:/absolute/remote/dir")
    parser.add_argument("--direction", choices=["push", "pull"], required=True)
    parser.add_argument("--port", type=int, default=None, help="Optional SSH port override (defaults to ~/.ssh/config).")
    parser.add_argument("--dry-run", action="store_true", help="Print plan without connecting or transferring.")
    parser.add_argument("--force", action="store_true", help="Proceed despite three-way conflicts (skipping protected files).")
    args = parser.parse_args()

    if ":" not in args.target:
        parser.error("--target must be formatted as user@host:/path/to/dir")
    host, remote_dir = args.target.split(":", 1)
    bundle = Path(args.source)
    if args.direction == "push" and not bundle.exists():
        raise FileNotFoundError(f"Local bundle not found: {bundle}")

    local_hashes = _scan_local(bundle) if bundle.exists() else {}
    state_path = bundle / STATE_FILE
    base_hashes = json.loads(state_path.read_text(encoding="utf-8")) if state_path.exists() else {}

    if args.dry_run:
        # In dry-run mode we don't connect to remote; preview against base_hashes.
        to_transfer, skipped, conflicts = _plan_sync(local_hashes, base_hashes, base_hashes, args.direction)
        print(f"[sync_usd_ssh] DRY-RUN {args.direction} | local={bundle} <-> {host}:{remote_dir} (port {args.port})")
        print(f"  local files: {len(local_hashes)} | baseline files: {len(base_hashes)} | pending transfer: {len(to_transfer)}")
        if skipped:
            print(f"  protected (never overwritten on push): {skipped}")
        for f in to_transfer[:25]:
            print(f"    -> {f}")
        if len(to_transfer) > 25:
            print(f"    ... (+{len(to_transfer) - 25} more files)")
        return

    remote_hashes = _scan_remote(host, remote_dir, port=args.port)
    to_transfer, skipped, conflicts = _plan_sync(local_hashes, remote_hashes, base_hashes, args.direction)
    if skipped:
        print(f"[sync_usd_ssh] Protected remote override files skipped: {skipped}")
    if conflicts and not args.force:
        print(f"[sync_usd_ssh] CONFLICT detected in {len(conflicts)} files (use --force to override):", file=sys.stderr)
        for f in conflicts[:20]:
            print(f"  ! {f}", file=sys.stderr)
        sys.exit(2)

    if not to_transfer:
        print("[sync_usd_ssh] Everything is already in sync.")
        return

    print(f"[sync_usd_ssh] {args.direction.upper()} {len(to_transfer)} files -> {host}:{remote_dir}")
    if args.direction == "push":
        _transfer_push(bundle, host, remote_dir, to_transfer, port=args.port)
        new_base = {**base_hashes, **{k: local_hashes[k] for k in to_transfer}}
    else:
        _transfer_pull(bundle, host, remote_dir, to_transfer, port=args.port)
        new_base = {**base_hashes, **{k: remote_hashes[k] for k in to_transfer}}

    state_path.write_text(json.dumps(new_base, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"[sync_usd_ssh] Done. Updated {state_path}")


if __name__ == "__main__":
    main()
