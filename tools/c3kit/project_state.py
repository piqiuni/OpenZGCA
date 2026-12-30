"""Cross-agent structured project state & four-state QA gate tracking."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path

BASE = Path(__file__).resolve().parent
DEFAULT_PATH = BASE / 'project-state.json'


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def default_state():
    return {
        'schemaVersion': 1,
        'taskMode': 'revision',
        'claimId': '',
        'spaceId': '',
        'baseModel': None,
        'confirmedFacts': [],
        'frozenObjects': [],
        'inventoryPath': 'inventory.json',
        'camerasPath': 'cameras.json',
        'patchPath': 'patch.json',
        'interactionPath': 'interaction.json',
        'changes': [],
        'checks': {
            'geometry': 'pending',
            'file': 'pending',
            'visual': 'pending_visual_review',
            'human': 'pending',
        },
        'verifierHistory': [],
        'lastBuild': None,
        'lastUpload': None,
        'knownIssues': [],
        'nextAction': '确定任务类型并获取真实底模',
        'updatedAt': utc_now(),
    }


def load_state(path=DEFAULT_PATH):
    p = Path(path)
    if not p.is_file():
        return default_state()
    data = json.loads(p.read_text(encoding='utf-8'))
    merged = default_state()
    merged.update(data)
    if isinstance(data.get('checks'), dict):
        merged['checks'] = {**default_state()['checks'], **data['checks']}
    return merged


def save_state(state, path=DEFAULT_PATH):
    state['updatedAt'] = utc_now()
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(state, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return state


def update_state(updates, path=DEFAULT_PATH):
    state = load_state(path)
    for key, value in updates.items():
        if key == 'checks' and isinstance(value, dict):
            state['checks'].update(value)
        else:
            state[key] = value
    return save_state(state, path)


def record_qa(report_path, path=DEFAULT_PATH):
    report = json.loads(Path(report_path).read_text(encoding='utf-8'))
    if report.get('schemaVersion') != 1 or report.get('verifierMode') not in ('subagent', 'self'):
        raise SystemExit('Invalid qa-report.json schemaVersion or verifierMode.')
    checks = report.get('checks') or {}
    for key in ('geometry', 'file', 'visual', 'human'):
        if checks.get(key) not in ('pass', 'fail', 'warn', 'pending', 'pending_visual_review', 'skipped'):
            raise SystemExit(f'Invalid check status for {key}')
    # Technical pass must never override missing or failed visual review.
    all_views = list(report.get('alignmentViews') or []) + list(report.get('reviewViews') or [])
    has_view_fail = any(v.get('status') == 'FAIL' for v in all_views if isinstance(v, dict))
    has_blockers = bool(report.get('blockers'))
    overall = (
        checks['geometry'] == 'pass'
        and checks['file'] == 'pass'
        and checks['visual'] == 'pass'
        and checks['human'] != 'fail'
        and not has_view_fail
        and not has_blockers
    )
    report['overallPass'] = overall
    state = load_state(path)
    state['checks'].update(checks)
    state.setdefault('verifierHistory', []).append({
        'recordedAt': utc_now(),
        'verifierMode': report['verifierMode'],
        'overallPass': overall,
        'checks': checks,
        'blockerCount': len(report.get('blockers') or []),
        'reportPath': str(report_path),
    })
    if checks['visual'] != 'pass':
        state['nextAction'] = '完成真实目视核验（当前仍为待视觉审核或失败）'
    elif not overall:
        state['nextAction'] = '根据核验阻塞项修复模型或相机后重新核验'
    else:
        state['nextAction'] = '向用户展示 2图/3图评审包与俯视图并等待确认上传'
    save_state(state, path)
    return report


def summary_text(state):
    checks = state.get('checks') or {}
    return '\n'.join([
        f"模式: {state.get('taskMode')} | 空间: {state.get('spaceId') or '未定'} | 认领: {state.get('claimId') or '无'}",
        f"底模: {(state.get('baseModel') or {}).get('baseVersion') or '未获取'}",
        f"四态校验: geometry={checks.get('geometry')} file={checks.get('file')} visual={checks.get('visual')} human={checks.get('human')}",
        f"已知问题: {len(state.get('knownIssues') or [])} | 下一步: {state.get('nextAction')}",
    ])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='cmd', required=True)
    p_show = sub.add_parser('show')
    p_show.add_argument('--path', type=Path, default=DEFAULT_PATH)
    p_init = sub.add_parser('init')
    p_init.add_argument('--mode', choices=('new', 'revision', 'correction'), default='revision')
    p_init.add_argument('--space-id', default='')
    p_init.add_argument('--claim-id', default='')
    p_init.add_argument('--path', type=Path, default=DEFAULT_PATH)
    p_qa = sub.add_parser('record-qa')
    p_qa.add_argument('--report', type=Path, required=True)
    p_qa.add_argument('--path', type=Path, default=DEFAULT_PATH)
    args = parser.parse_args()
    if args.cmd == 'show':
        print(summary_text(load_state(args.path)))
    elif args.cmd == 'init':
        state = update_state({'taskMode': args.mode, 'spaceId': args.space_id, 'claimId': args.claim_id}, args.path)
        print(summary_text(state))
    else:
        res = record_qa(args.report, args.path)
        print(json.dumps({'ok': True, 'overallPass': res['overallPass'], 'checks': res['checks']}, ensure_ascii=False))
