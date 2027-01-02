import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

const C3KIT = resolve(import.meta.dirname, 'c3kit')

function runPy(args, options = {}) {
  const configured = process.env.OPENZGCA_PYTHON
  let res = spawnSync(configured || 'python', args, { encoding: 'utf8', ...options })
  if (!configured && res.error?.code === 'ENOENT') {
    res = spawnSync('python3', args, { encoding: 'utf8', ...options })
  }
  return res
}

test('project_state.py init, record-qa, and show enforce four-state QA gate', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oz-pstate-'))
  try {
    const statePath = join(dir, 'project-state.json')
    const script = join(C3KIT, 'project_state.py')
    const init = runPy([script, 'init', '--mode', 'correction', '--space-id', 'zone-c', '--claim-id', 'c1', '--path', statePath])
    assert.equal(init.status, 0, init.stderr)
    assert.match(init.stdout, /模式: correction \| 空间: zone-c \| 认领: c1/)
    assert.match(init.stdout, /visual=pending_visual_review/)

    const pendingReport = join(dir, 'qa-pending.json')
    writeFileSync(pendingReport, JSON.stringify({
      schemaVersion: 1,
      verifierMode: 'subagent',
      checks: { geometry: 'pass', file: 'pass', visual: 'pending_visual_review', human: 'pending' },
      alignmentViews: [],
      reviewViews: [],
      blockers: [],
    }))
    const resPending = runPy([script, 'record-qa', '--report', pendingReport, '--path', statePath])
    assert.equal(resPending.status, 0, resPending.stderr)
    assert.equal(JSON.parse(resPending.stdout).overallPass, false)

    const passReport = join(dir, 'qa-pass.json')
    writeFileSync(passReport, JSON.stringify({
      schemaVersion: 1,
      verifierMode: 'subagent',
      checks: { geometry: 'pass', file: 'pass', visual: 'pass', human: 'pending' },
      alignmentViews: [{ viewId: 'cam-01', status: 'PASS' }],
      reviewViews: [{ viewId: 'cam-01', status: 'PASS' }],
      blockers: [],
    }))
    const resPass = runPy([script, 'record-qa', '--report', passReport, '--path', statePath])
    assert.equal(resPass.status, 0, resPass.stderr)
    assert.equal(JSON.parse(resPass.stdout).overallPass, true)

    const show = runPy([script, 'show', '--path', statePath])
    assert.equal(show.status, 0, show.stderr)
    assert.match(show.stdout, /visual=pass/)
    const persisted = JSON.parse(readFileSync(statePath, 'utf8'))
    assert.equal(persisted.verifierHistory.length, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('spatial_validate.py expand_patch_targets handles 2D, 3D, dict polygons and aliases', () => {
  const probe = `
import json, sys
sys.path.insert(0, sys.argv[1])
from spatial_validate import expand_patch_targets
patch = {
  "ops": [
    {"op": "cutout", "semanticId": "campus_paving_base", "targetPolygon": [[10, 0.2, 20], [16, 0.2, 20], [16, 0.2, 30], [10, 0.2, 30]]},
    {"action": "modify", "targetId": "bollard_group", "polygon": [{"x": -2, "z": 5}, {"x": 4, "z": 5}, {"x": 4, "z": 9}]},
    {"op": "delete", "targetIds": ["old_sign"], "cutoutPolygon": [[0, 1], [3, 1], [3, 4]]},
  ]
}
manifest = {
  "semanticGroups": [{"semanticId": "bollard_group", "leafIds": ["bollard_1"], "children": [], "nodeNames": ["Original__bollard_1"]}],
  "objects": [
    {"semanticId": "campus_paving_base", "nodeName": "Original__paving"},
    {"semanticId": "bollard_1", "nodeName": "Original__bollard_1"},
    {"semanticId": "old_sign", "nodeName": "Original__old_sign"},
  ],
}
raw_ids, ids, nodes, bounds = expand_patch_targets(patch, manifest)
print(json.dumps({"raw_ids": sorted(raw_ids), "ids": sorted(ids), "nodes": sorted(nodes), "bounds": bounds}))
`
  const res = runPy(['-c', probe, C3KIT])
  assert.equal(res.status, 0, res.stderr)
  const out = JSON.parse(res.stdout)
  assert.deepEqual(out.ids, ['bollard_1', 'bollard_group', 'campus_paving_base', 'old_sign'])
  assert.deepEqual(out.nodes, ['Original__bollard_1', 'Original__old_sign', 'Original__paving'])
  assert.deepEqual(out.bounds[0], [10, -5, 20, 16, 5, 30])
  assert.deepEqual(out.bounds[1], [-2, -5, 5, 4, 5, 9])
  assert.deepEqual(out.bounds[2], [0, -5, 1, 3, 5, 4])
})

test('camera_solver.py handles gimbal-lock rotation without mixing R_cv and R_c2w', () => {
  const probe = `
import json, math, sys
sys.path.insert(0, sys.argv[1])
import cv2, numpy as np
from camera_solver import opencv_to_blender_pose
# Construct a rotation matrix where R_c2w[0,0] = R_c2w[1,0] = 0 (gimbal lock sy == 0).
R_c2w_target = np.array([[0.0, 0.0, 1.0], [0.0, 1.0, 0.0], [-1.0, 0.0, 0.0]], dtype=np.float64)
flip = np.diag([1.0, -1.0, -1.0])
R_cv = (R_c2w_target @ flip).T
rvec, _ = cv2.Rodrigues(R_cv)
tvec = np.array([[1.0], [2.0], [3.0]], dtype=np.float64)
pos, rot = opencv_to_blender_pose(rvec, tvec)
assert all(math.isfinite(v) for v in pos + rot)
# Verify rx matches atan2(-R_c2w[1,2], R_c2w[1,1]) == 0 and ry == pi/2
assert abs(rot[0]) < 1e-5, rot
assert abs(rot[1] - math.pi / 2) < 1e-5, rot
print(json.dumps({"pos": pos, "rot": rot}))
`
  const res = runPy(['-c', probe, C3KIT])
  assert.equal(res.status, 0, res.stderr)
  assert.ok(JSON.parse(res.stdout).rot.length === 3)
})

test('camera_solver.py CLI solve and check succeed on synthetic correspondences', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oz-camsolver-'))
  try {
    const anchorsPath = join(dir, 'anchors.json')
    const outPath = join(dir, 'cameras.json')
    const buildAnchors = `
import json, sys
import cv2, numpy as np
w, h, sw, focal = 1280, 720, 36.0, 24.0
fx = fy = focal / sw * w
K = np.array([[fx, 0, w/2], [0, fy, h/2], [0, 0, 1]], dtype=np.float64)
pts3d = np.array([
  [-4, -2, 0], [4, -2, 0], [4, 2, 0], [-4, 2, 0],
  [-3, 0, 3], [3, 0, 3], [0, -3, 2], [0, 3, 2],
], dtype=np.float64)
rvec, _ = cv2.Rodrigues(np.array([[1,0,0],[0,0,-1],[0,1,0]], dtype=np.float64))
tvec = np.array([[0.0], [0.0], [18.0]], dtype=np.float64)
pts2d, _ = cv2.projectPoints(pts3d, rvec, tvec, K, np.zeros(5))
pts2d = pts2d.reshape(-1, 2)
spec = {
  "sharedIntrinsics": {"width": w, "height": h, "sensorWidthMm": sw, "focalMm": focal},
  "views": [{
    "viewId": "cam-01", "role": "target", "frameIndex": 1,
    "points3d": pts3d.tolist(),
    "points2d": pts2d.tolist(),
  }],
}
open(sys.argv[1], "w", encoding="utf-8").write(json.dumps(spec))
`
    const prep = runPy(['-c', buildAnchors, anchorsPath])
    assert.equal(prep.status, 0, prep.stderr)
    const script = join(C3KIT, 'camera_solver.py')
    const solve = runPy([script, 'solve', '--anchors', anchorsPath, '--out', outPath])
    assert.equal(solve.status, 0, solve.stderr)
    assert.equal(JSON.parse(solve.stdout).views, 1)
    const check = runPy([script, 'check', '--cameras', outPath, '--max-error', '2.0'])
    assert.equal(check.status, 0, check.stderr)
    assert.equal(JSON.parse(check.stdout).ok, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
