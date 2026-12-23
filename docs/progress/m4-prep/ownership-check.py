#!/usr/bin/env python3
"""Proof that no file has two owners while M4 and M5 build side by side (M4 spec 12.3). No network, nothing is written.

    python docs/progress/m4-prep/ownership-check.py [<commit>]      (default: the pinned commit)

Every path of the commit's tree, as the bridge leaves it, and every path the specs plan must match exactly ONE line of RULES.
Owners: L4, L5 the two leads; S1-S6, T1-T4 the streams; BR a bridge file (the M4 lead changes it, on request, and tells M5);
GEN generated, never merged by hand; FZ nobody in M4 or M5 (a need goes to the supervisor)."""
import re
import subprocess
import sys

PIN = '80f5eda1'
M = r'services/api/src/modules/'
J = r'workers/jobs/'
R = r'apps/recruiter/'
S = r'packages/shared/src/'
RULES = [
    # --- packages
    ('S1', r'packages/(band-engine|integrity-derive)/.*'),
    ('S3', r'packages/(capture|jpeg-check)/.*'),
    ('T1', r'packages/scoring/.*'),
    ('T2', r'packages/vendors/src/(bedrock/.*|stt-.*|consistency-.*|llm-.*|index(\.test)?\.ts)'),
    ('FZ', r'packages/vendors/src/(key-manager|messaging).*'),
    ('L5', r'packages/vendors/[^/]+'),
    ('L4', S + r'(contracts-(m4|m3b|candidate|d1-integrity)|signal-catalog|canonical-notice|notice-.*|candidate-summary|session-chain|evidence-check|voice-policy|device-policy|connectivity-policy|photo-oval|words|phrases-v1)(\.test)?\.ts'),
    ('L5', S + r'(contracts-(m5|m1|m1-.*|d1-quality)|item-hash)(\.test)?\.ts'),
    ('BR', S + r'(stage-registry|session-facts|session-position|session-layout|jobs|contracts-d1|index)(\.test|\.test-d)?\.ts'),
    ('FZ', S + r'(log/.*|(contracts|contracts-tenancy|contracts-m2|contracts-m2-dob|contracts-pg-time|contracts-schema-walk|health|version|canonical-json|sha256-sync|invite-email)(\.test)?\.ts)'),
    ('BR', r'packages/shared/[^/]+'),
    ('L5', r'packages/(item-delivery|item-variants)/.*'),
    ('GEN', r'packages/db-types/src/database\.ts'),
    ('FZ', r'packages/(db-types/(?!src/database\.ts).*|pii-crypto/.*|ui/.*|workers-http/.*)'),
    ('BR', r'packages/config/.*'),
    # --- edge
    ('S2', r'workers/edge/src/.*'),
    ('GEN', r'(workers/edge|workers/jobs|services/api)/worker-configuration\.d\.ts'),
    ('L4', r'workers/edge/(?!worker-configuration)[^/]+'),
    # --- jobs
    ('S4', J + r'src/(integrity|similarity|media-check|mirror|sweep)/.*'),
    ('T3', J + r'src/(quality|grading|transcribe)/.*'),
    ('L5', J + r'src/(drafting|members)/.*'),
    ('FZ', J + r'src/(messaging|scheduler|extra-time-sla)/.*'),
    ('BR', J + r'src/(queue/.*|[^/]+)'),
    ('S4', J + r'db-test/(m4-.*|lab-mode|revision)\.db\.test\.ts'),
    ('T3', J + r'db-test/(m5-.*|scoring)\.db\.test\.ts'),
    ('BR', J + r'db-test/(?!m4-|m5-|lab-mode|revision|scoring).*'),
    ('BR', J + r'(?!worker-configuration)[^/]+'),
    # --- api
    ('S6', M + r'(report-integrity|media|integrity-settings|candidate|candidate-gateway)/.*'),
    ('S6', M + r'tests/package/integrity-part(\.test)?\.ts'),
    ('T4', M + r'tests/package/items-part(\.test)?\.ts'),
    ('BR', M + r'tests/package/(core|v1|parts)(\.test)?\.ts'),
    ('T4', M + r'tests/[^/]+'),
    ('T4', M + r'(bank|imports|templates|report-quality|ai-drafts|reports|pools|library)/.*'),
    ('FZ', M + r'(accommodations|assignments|candidates|drives|invitations|members|messages|org-policies|outbox|slots|uploads|webhooks)/.*'),
    ('BR', M + r'README\.md'),
    ('BR', r'services/api/(src/[^/]+|(?!worker-configuration)[^/]+)'),
    # --- candidate app
    ('L4', r'apps/candidate/src/(candidate-guards|security-hygiene)\.test\.ts'),
    ('S5', r'apps/candidate/src/(?!candidate-guards\.test|security-hygiene\.test).*'),
    ('L4', r'apps/candidate/(?!src/).*'),
    # --- recruiter app
    ('S6', R + r'src/(authoring|settings|review)/.*'),
    ('T4', R + r'src/(bank|library)/.*'),
    ('T4', R + r'src/reports/QualityCard(\.test)?\.(tsx|module\.css)'),
    ('BR', R + r'src/reports/(Cards|CardShell)\.tsx'),
    ('S6', R + r'src/reports/(?!QualityCard|Cards\.tsx|CardShell\.tsx).*'),
    ('L4', R + r'src/((api|common|tests)/.*|[^/]+)'),
    ('FZ', R + r'src/(auth|drives|outbox|shell|accommodations)/.*'),
    ('L4', R + r'(?!src/).*'),
    # --- database
    ('BR', r'supabase/migrations/\d{14}_m4_bridge.*\.sql'),
    ('L4', r'supabase/migrations/\d{14}_m4_(?!bridge).*\.sql'),
    ('L5', r'supabase/migrations/\d{14}_m5_.*\.sql'),
    ('FZ', r'supabase/migrations/\d{14}_(?!m4_|m5_).*\.sql'),
    ('L4', r'supabase/tests/rls_(m4_.*|roles_m4)\.test\.sql'),
    ('L5', r'supabase/tests/rls_(m5_.*|roles_m5)\.test\.sql'),
    ('GEN', r'supabase/tests/(catalog_meta\.test\.sql|catalog-min-count|rls-min-count)'),
    ('BR', r'supabase/tests/(catalog_probe\.test\.sql|rls_(?!m4_|m5_|roles_m4|roles_m5).*)'),
    ('BR', r'supabase/(seed\.sql|config\.toml|\.gitignore|templates/.*|catalog-checks/.*)'),
    # --- scripts, e2e, docs, root
    ('L4', r'scripts/(races/m4\.mjs|fixtures/m4-.*)'),
    ('L5', r'scripts/(races/m5\.mjs|measure-scoring\.mjs|eval-injection\.mjs|lib/sim-.*|ops/(requeue-scoring|grader-config|bedrock-check|grade-spread)\.mjs)'),
    ('BR', r'scripts/(?!races/m[45]\.mjs|fixtures/m4-|measure-scoring|eval-injection|lib/sim-|ops/(requeue-scoring|grader-config|bedrock-check|grade-spread)).*'),
    ('L4', r'e2e/(tests/m4-.*|dc/.*)'),
    ('L5', r'e2e/tests/m5-.*'),
    ('BR', r'e2e/(?!tests/m4-|tests/m5-|dc/).*'),
    ('L4', r'docs/(adr/ADR-03[67].*|progress/m4.*|milestones/M4.*)'),
    ('L5', r'docs/(adr/ADR-038.*|infra/bedrock\.md|progress/m5.*|milestones/M5.*)'),
    ('BR', r'docs/adr/README\.md'),
    ('FZ', r'docs/(?!adr/(README\.md|ADR-03[678])|infra/bedrock\.md|progress/m[45]|milestones/M[45]).*'),
    ('L4', r'specs/m4-.*'),
    ('L5', r'specs/m5-.*'),
    ('FZ', r'specs/(?!m4-|m5-).*'),
    ('FZ', r'\.(github|claude)/.*'),
    ('FZ', r'config/.*'),
    ('BR', r'[^/]+'),
]
# What the bridge moves or splits: old path -> new paths.
MOVES = {
    J + 'src/quality/layout.ts': [S + 'session-layout.ts'],
    M + 'tests/package.ts': [M + 'tests/package/v1.ts'],
    M + 'tests/package-v2.ts': [M + 'tests/package/core.ts'],
}
PLANNED = """
packages/integrity-derive/src/derive.ts packages/integrity-derive/src/coverage.test.ts packages/capture/src/face/worker.ts
packages/jpeg-check/src/index.ts packages/scoring/src/injection.ts packages/scoring/fixtures/attacks.json
packages/vendors/src/bedrock/client.ts packages/vendors/src/stt-provider.ts packages/vendors/src/stt-mock.ts
packages/vendors/src/consistency-check.ts packages/shared/src/stage-registry.ts packages/shared/src/session-facts.ts
packages/shared/src/session-position.test.ts packages/shared/src/contracts-m4.ts packages/shared/src/contracts-m5.test.ts
packages/shared/src/contracts-d1-quality.ts packages/shared/src/contracts-d1-integrity.ts packages/shared/src/photo-oval.ts
packages/shared/src/words.test.ts packages/shared/src/evidence-check.ts packages/shared/src/evidence-check.test.ts packages/shared/src/phrases-v1.ts packages/shared/src/notice-v3.ts
workers/edge/src/session-tickets.test.ts workers/edge/src/routes-evidence.ts workers/edge/src/lobby-warmup.test.ts
workers/jobs/src/integrity/register.ts workers/jobs/src/integrity/revision.test.ts workers/jobs/src/similarity/duplicates.test.ts
workers/jobs/src/media-check/check.test.ts workers/jobs/src/mirror/round-trips.test.ts workers/jobs/src/sweep/take-in-turn.test.ts
workers/jobs/src/quality/register.ts workers/jobs/src/quality/voice-selection.test.ts workers/jobs/src/grading/handler.ts
workers/jobs/src/transcribe/vendor-jobs.test.ts workers/jobs/src/queue/registry.ts workers/jobs/src/queue/side-consumer.ts
workers/jobs/db-test/lab-mode.db.test.ts workers/jobs/db-test/revision.db.test.ts workers/jobs/db-test/scoring.db.test.ts
services/api/src/modules/tests/package/integrity-part.ts services/api/src/modules/tests/package/items-part.ts
services/api/src/modules/tests/package/parts.test.ts services/api/src/modules/bank/routes.inventory.ts
services/api/src/modules/bank/rubrics.ts services/api/src/modules/report-integrity/timeline.ts
services/api/src/modules/report-integrity/leak.test.ts services/api/src/modules/drives/routes.inventory.ts
apps/candidate/src/warmup/Warmup.tsx apps/candidate/src/probe/Probe.tsx apps/candidate/src/test/TypingItem.tsx
apps/candidate/public/models/face.tflite apps/candidate/public/warmup/warmup-v1.json
apps/recruiter/src/reports/CardShell.tsx apps/recruiter/src/reports/QualityCard.tsx apps/recruiter/src/reports/QualityCard.module.css
apps/recruiter/src/reports/IntegrityCard.tsx apps/recruiter/src/bank/rubrics/RubricForm.tsx apps/recruiter/src/bank/voice/VoiceForm.tsx
supabase/migrations/20270101000000_m4_bridge.sql supabase/migrations/20270101000001_m4_settings.sql
supabase/migrations/20270101000002_m5_quality.sql supabase/tests/rls_m4_facts.test.sql supabase/tests/rls_roles_m5.test.sql
supabase/tests/rls_m5_runs.test.sql scripts/races/m4.mjs scripts/races/m5.mjs scripts/measure-scoring.mjs scripts/lib/sim-bedrock.mjs
scripts/ops/requeue-scoring.mjs scripts/ops/grade-spread.mjs scripts/fixtures/m4-frames.mjs e2e/tests/m4-axe.spec.ts e2e/tests/m4-preload.spec.ts e2e/tests/m5-scoring.spec.ts e2e/dc/page.html
docs/adr/ADR-036-face-detector.md docs/adr/ADR-038-bedrock-signing.md docs/infra/bedrock.md
""".split()


def main() -> int:
    commit = sys.argv[1] if len(sys.argv) > 1 else PIN
    out = subprocess.run(['git', '-c', 'core.quotepath=off', 'ls-tree', '-r', '--name-only', '--full-tree', commit],
                         capture_output=True, check=True).stdout.decode('utf-8').splitlines()
    paths = sorted({n for p in out for n in MOVES.get(p, [p])} | set(PLANNED))
    rules = [(o, re.compile(r)) for o, r in RULES]
    count, bad = {}, 0
    for p in paths:
        owners = [o for o, r in rules if r.fullmatch(p)]
        if len(owners) != 1:
            bad += 1
            print(f'{"NO OWNER" if not owners else "TWO OWNERS " + "+".join(owners)}: {p}')
        else:
            count[owners[0]] = count.get(owners[0], 0) + 1
    print(f'{len(paths)} files at {commit}, {len(PLANNED)} of them planned: {bad} without exactly one owner')
    print('  '.join(f'{o} {n}' for o, n in sorted(count.items())))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
