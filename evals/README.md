# Assistant evaluation corpus

This corpus contains stable copies of Garrett's completed publication introductions from
`/Users/garrettpetersen/records-of-the-grand-historian/ebooks/publication-descriptions/`:

- `shiji.md`
- `hanshu.md`
- `sanguozhi.md`
- `houhanshu.md` (the Fan Ye biography)

`cases.json` applies exact, reversible mutations at runtime. The source copies remain untouched,
which lets clean cases measure false positives and mutated cases measure whether the assistant
finds planted typos, factual errors, and awkward local wording.

## Spending safeguards

Paid evals are deliberately separate from `npm test`, builds, deployment, and CI. The runner:

- refuses non-interactive execution;
- requires a fresh random confirmation code for every paid invocation;
- requires every case id to be named explicitly;
- permits at most four cases per process;
- runs sequentially with no automatic retries;
- caps each case at 125,000 allowance units (about $0.25 on Pro or $0.025 on Free);
- writes results only under the gitignored `evals/results/` directory.

List cases without spending anything:

```sh
npm run eval:assistant -- --list
```

Preview an exact run and its hard cost ceiling without loading an API key:

```sh
npm run eval:assistant -- --dry-run --plan pro --case houhanshu-wrong-execution-age
```

Run one case manually:

```sh
npm run eval:assistant -- --run --plan pro --case houhanshu-wrong-execution-age
```

Repeat `--case <id>` to select up to four explicit cases. There is intentionally no `--all` mode.
Wikipedia and Brave are available automatically in every case. A case's `openAiSearch` field
controls only the higher-cost OpenAI web-search fallback.
The automatic checks cover anchors, planted issues, correct-fact false positives, comment length,
and the three-word replacement boundary. Voice preservation and genuine actionability still require
a human rating in the saved report.
