# One owner per file: M4 S1 to S6, M5 T1 to T4, the two leads

Follows M4 spec §12.3 (which wins over M5 §11.2) with the additions marked **+**. **Proof:** `python docs/progress/m4-prep/ownership-check.py` matches every path of the pinned commit, as the bridge leaves it, and every file the specs plan against the rules below, and fails unless each path has exactly one owner. Result at the pin:
```
2107 files at 80f5eda1, 80 of them planned: 0 without exactly one owner
BR 561  FZ 610  GEN 7  L4 95  L5 94  S1 22  S2 129  S3 2  S4 49  S5 218  S6 128  T1 2  T2 11  T3 20  T4 159
```
Run it again with the reviewed M3b tip as its argument before the briefs go out.

| Owner | Files |
| --- | --- |
| **S1** | `packages/{band-engine,integrity-derive}/**` |
| **S2** | `workers/edge/src/**` |
| **S3** | `packages/{capture,jpeg-check}/**` |
| **S4** | `workers/jobs/src/{integrity,similarity,media-check,mirror,sweep}/**`; `workers/jobs/db-test/{m4-*,lab-mode,revision}.db.test.ts` |
| **S5** | `apps/candidate/src/**` except the two guard tests |
| **S6** | `services/api/src/modules/{report-integrity,media,integrity-settings,candidate,candidate-gateway}/**`, `tests/package/integrity-part.ts`; `apps/recruiter/src/{authoring,settings,review}/**`, `apps/recruiter/src/reports/**` except the quality card and the shell |
| **T1** | `packages/scoring/**` |
| **T2** | `packages/vendors/src/{bedrock/**,stt-*,consistency-*,llm-*,index.ts}` |
| **T3** | `workers/jobs/src/{quality,grading,transcribe}/**`; `workers/jobs/db-test/{m5-*,scoring}.db.test.ts` |
| **T4** | `services/api/src/modules/{bank,imports,templates,tests,report-quality,ai-drafts,reports,pools,library}/**` except `tests/package/{core,v1,integrity-part}`; `apps/recruiter/src/{bank,library}/**`, `reports/QualityCard.*` |
| **L4** (M4 lead) | `packages/shared/src/{contracts-m4,contracts-candidate,contracts-m3b,contracts-d1-integrity,signal-catalog,notice-*,canonical-notice,candidate-summary,session-chain,photo-oval,words,phrases-v1}`; migrations `m4_*`; `rls_m4_*`, `rls_roles_m4`; the candidate app's root, guards, headers, models; `apps/recruiter/src/{api,common}/**` and its root files **+**; `e2e/tests/m4-*`, `e2e/dc`; ADR-036, 037 |
| **L5** (M5 lead) | `packages/shared/src/{contracts-m5,contracts-m1,contracts-d1-quality,item-hash}`; migrations `m5_*`; `rls_m5_*`, `rls_roles_m5`; `workers/jobs/src/{drafting,members}/**`; `packages/{item-delivery,item-variants}/**`; `e2e/tests/m5-*`; measuring and ops scripts of M5; ADR-038 |
| **BR** (bridge) | `workers/jobs/src/{queue/**,index.ts,…}`, `wrangler.jsonc`, `package.json` files, `packages/config/**`, the shared registry files, `contracts-d1.ts`, `tests/package/{core,v1}`, `reports/{Cards,CardShell}.tsx`, `supabase/seed.sql`, older pgTAP files, `scripts/**`, `e2e/playwright.config.ts`, root files. The M4 lead changes them, on request, in a small commit, and tells M5 |
| **GEN** | `packages/db-types/src/database.ts`, `worker-configuration.d.ts`, `catalog_meta.test.sql`, the two count files: generated or added up again after a merge |
| **FZ** | Everything else (`messaging`, `drives`, `invitations`, `auth`, `outbox`, …). A need goes to the supervisor |

**Decided here because the spec leaves it open (+):**
1. `apps/recruiter/src/{api,common}/**` and `routes.tsx` belong to the **M4 lead**, not to stream S6: S6 and T4 both need new endpoints and routes, and one of them would have to wait for the other. Both leads collect the wishes; the M4 lead adds them **before** S6 and T4 start (timeline, rubrics, quality states).
2. `workers/jobs/src/{drafting,members}/**` belong to the M5 lead (migration M5-c and its fixes), not to T3: M5 spec §11.3 does not give them to a stream.
3. The typing choice in the section editor (`authoring/**`) and the marks of M5 in the results list and the review queue (`review/**`) are **S6's**, on M5's contracts (A5-12, A5-37).
4. `workers/jobs/db-test`: new files by prefix; `harness.ts`, `fixtures.ts` and the old tests are bridge files.
5. `mirror/**` test helpers import `qualityHandlers` from `quality/fake-db.test-helpers.ts` (T3). T3 may add to that file, but keeps its exports.

6. **Before S6 starts, the M4 lead changes S6's files once** (supervisor, 2026-12-24): `report-integrity/{routes,projection,reasons}.ts` and `reports/{ReportPage,StartPhotoPanel,IntegrityCard}.tsx` in the commit of migration M4-c (A4-15 and the sentence for staff without an assignment).

**Compared with M4 spec §12.3, row by row, on 2026-12-23** (the founder ordered "file ownership exactly as in M4 spec 12.3"). Every row agrees but for these three places, where a file inside a folder that §12.3 gives to M5 has another owner:
| File | §12.3 | Here | Why |
| --- | --- | --- | --- |
| `services/api/src/modules/tests/package/v1.ts`, `parts.test.ts` | `tests/**` is M5's, but for `integrity-part.ts`; the "package core" is a bridge file | bridge file | They are the unchanged old builder and the recorded bytes of v1 to v3; §12.3 names only the core |
| `workers/jobs/src/quality/layout.ts` | `quality/**` is M5's | moves to `packages/shared/src/session-layout.ts`, bridge file | B-11: three files of M4's `mirror/**` import it |
| `packages/vendors/src/{messaging*,key-manager*}` | `packages/vendors` is M5's | nobody in M4 or M5 | They belong to M2's messaging; M5 needs no change there. Stricter, not different |

Not a difference: §12.3 splits `reports/` into M4's and M5's card files; the shell they share (`Cards.tsx`, `CardShell.tsx`) is a bridge file, because §12.3 does not name it.
Nor is `workers/edge/worker-configuration.d.ts`: it is generated, and M4 regenerates it.
