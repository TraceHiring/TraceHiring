# M3b FIX round (from 2026-12-24)

Kept by the lead. The findings are those of `docs/reviews/M3b.md` (branch `m3b/review`), and what the reviews of the fixes found. Every fix has a test that
failed first, and each part of it was undone once to see a test fail.

| Ref | State | Commit |
| --- | --- | --- |
| M3B-REV-1 (High) | Fixed; spec FIX-1 | `090d719d` |
| M3B-REV-2 (High), CONF-2 | Fixed; spec FIX-2, FIX-4 | `e520c9a2`, `d1c848e9`, and the commit that adds this file |
| M3B-REV-3 | Fixed, in the device check too; spec FIX-3 | `5f32418d` |
| M3B-REV-4 | Fixed | `99943a73` |
| M3B-REV-5 | Fixed; measured in Chromium at five sizes; `m3b-keyboard.spec.ts`; `m3b-undo/time-scrolls-away.patch` | `c7e6b27d` |
| M3B-REV-6 | Fixed | `4265d6a4` |

## Reviews of the two High fixes (`f4182342..d1c848e9`, 2026-12-24)
Two fresh Opus reviewers, spec and security: both **PASS WITH FINDINGS**, no Blocking or High. Linux CI 51494584196 on `d1c848e9`: all five jobs green,
60 browser tests passed.

| Ref | Finding | Outcome |
| --- | --- | --- |
| F1, SEC-3 | **Medium.** While the code of the status page loads, does not come or breaks, the page neither says that it must stay open nor asks | Fixed, one test of the three moments that failed first |
| F2 | Low. On hold the page spoke of the end of the test | Fixed: words of their own |
| F6, SEC-5 | Low. Three limits had no test | Three cases; each limit undone once |
| SEC-1, F5 | Low. Two sentences of FIX-1 said more than holds | Spec corrected |
| F3, F4, SEC-2, SEC-4 | Low. Rare orders in which something is shown late, or an answer is not whole | Accepted, named in FIX-1 and FIX-4 |
