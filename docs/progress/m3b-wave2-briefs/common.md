# Wave 2: what differs from Wave 1's `common.md`
- Two writers at once: D4 and D5, no shared file. D4 touches `contracts-candidate.ts`, D5 `contracts-d1.ts`, each only as its brief says.
- No scratch database for either. Do not start Docker, a browser or a full `pnpm verify`; single packages, one test process at a time.
- Commit trailer: `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. No push, no stash, never `--no-verify`, never `.env*`.
- The repo is public: no secret, no personal data, and no recipe for an open security finding in a commit, comment or test name.
- Rules 1 to 9 of `CLAUDE.md`: if one is unclear, leave that part out, go on, and report the question.
- Report as in `common.md`, at most 60 lines.
