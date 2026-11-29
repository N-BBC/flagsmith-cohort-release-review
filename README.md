# Cohort Release Review for Flagsmith

Before promoting a canary, a release owner needs to know who actually sees the flag. An enabled override for the wrong cohort can look fine in a configuration review. This Agent Skill uses the Flagsmith CLI to check the resolved Boolean state for an anonymous baseline, a known canary and a known control. It reports a release decision with the evidence needed to diagnose a mismatch.

The helper relies on `flagsmith evaluate` and its transient identity evaluation. It requests only `.enabled` from the CLI, then compares the result with the release policy. The release owner decides whether to promote.

## Setup and use

1. Install Node.js 22 or later. Download Flagsmith CLI v2.0.0 from the official releases and put the native binary on `PATH`. Alternatively, set `REVIEW_FLAGSMITH_CLI` to its absolute path. [Flagsmith CLI releases](https://github.com/Flagsmith/flagsmith-cli/releases/tag/v2.0.0)
2. Load the skill from `skills/cohort-release-review` in your Agent Skills-compatible client or ask the agent to follow its `SKILL.md`. Copy `demo/policy.json` and set the target environment, flag name and identities from your release plan. Use synthetic identifiers that exercise existing targeting rules. The manifest accepts 3–20 probes with unique names and identities.
3. Set `REVIEW_FLAGSMITH_ENVIRONMENT` to the target label and make the matching SDK environment key available as the `REVIEW_FLAGSMITH_SDK_KEY` secret. For a self-hosted instance, set `REVIEW_FLAGSMITH_SDK_URL` to the trusted SDK service origin or base path without `/api/v1/`. The default is the hosted Flagsmith Edge SDK service. The label check catches a mismatched job or policy label. The CI configuration supplies the correct key for that label.
4. Run the review from the repository root, substituting your policy file.

   ```sh
   node skills/cohort-release-review/scripts/review.mjs ./release-policy.json
   ```

The JSON receipt contains the environment, feature, decision and each probe's expected and observed state. Exit `0` means the sampled states matched, `1` means a mismatch or unverified state blocked the release, and `2` means the review could not start. The decision applies to the named probes at evaluation time.

| Finding | Release owner action |
| --- | --- |
| Control unexpectedly enabled | Inspect cohort membership, override ordering and default state before promotion. |
| Canary unexpectedly disabled | Confirm the intended identity resolves into the canary cohort. |
| Probe could not evaluate | Check the SDK key, endpoint and flag name, then repeat the review. |

## Reproduce the demo

Run the following command with the CLI installed. The demo calls the official CLI against a loopback fixture with simulated SDK responses and a synthetic key. It exercises the three release outcomes and checks that every identity request is transient.

```sh
node demo/run.mjs
```

The three successful probes produced **17 bytes and 6 tokens** with `--jq .enabled`, compared with **542 bytes and 138 tokens** for the same CLI's full JSON. The count uses `o200k_base` on CLI stdout. Use `--measure-text` to inspect the exact strings.

[Watch the narrated-by-captions demo on YouTube](https://youtu.be/0BGthBenT3M) or [download the MP4](demo/cohort-release-review.mp4). The clip is rendered from the asserted demo run. To regenerate it, install the Python packages `pillow`, `imageio-ffmpeg` and `tiktoken`, then run `python demo/render_video.py` with the same CLI on `PATH` or configured in `REVIEW_FLAGSMITH_CLI`.

Codex ran the three fixture scenarios. The compact JSON receipts returned by the helper measured 58 tokens for the passing review, 58 for the cohort mismatch and 59 for the simulated outage under `o200k_base`. These separate counts describe what the release agent reads after each review. The 6-token measurement above covers the three raw booleans in the passing case. Full model-session usage was not measured.

This project was prepared for Toggle Wars with Codex coding assistance. [Tracks and judging criteria](https://www.wemakedevs.org/hackathons/flagsmith#tracks)
