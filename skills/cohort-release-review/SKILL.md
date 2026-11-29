---
name: cohort-release-review
description: Check a Flagsmith canary release against an explicit cohort policy with the Flagsmith CLI. Use before recommending promotion or when diagnosing why a rollout exposed a Boolean flag to the wrong audience.
---

# Cohort release review

1. Confirm the target environment, exact Boolean feature name and expected enabled state for three probes. Use an anonymous baseline (disabled), a known synthetic canary (enabled) and a known synthetic control outside the canary (disabled). Add other synthetic identities when the release policy needs them.
2. Write a JSON policy in the working directory. Use a unique short label for each result and the synthetic identifier for its `identity`. Reserve `null` for the anonymous baseline.

   ```json
   {
     "environment": "staging",
     "feature": "invoice_preview",
     "probes": [
       {"name":"anonymous","identity":null,"enabled":false},
       {"name":"pilot","identity":"qa-pilot","enabled":true},
       {"name":"control","identity":"qa-control","enabled":false}
     ]
   }
   ```

3. Use the SDK key already configured for that environment via `REVIEW_FLAGSMITH_SDK_KEY`. Check the environment label against `REVIEW_FLAGSMITH_ENVIRONMENT` and confirm the key came from that target. Keep secrets in environment configuration. Run `node scripts/review.mjs <policy.json>` using the path relative to this skill directory. The helper calls `flagsmith evaluate` with `--jq .enabled` and transient identity evaluation. Use `REVIEW_FLAGSMITH_SDK_URL` for a trusted self-hosted SDK endpoint.
4. Report the decision, failed probe labels and one action for the release owner. `allow` means these probes agree at evaluation time. Ask the release owner to review the rollout before promotion. `block` means hold promotion. An enabled control suggests a targeting or override error, and a disabled canary suggests cohort membership or targeting drift. An evaluation failure means inspect the environment binding, exact flag name and SDK availability, then repeat the review.

Keep the review scoped to reading Flagsmith. Release owners control rollout changes in their normal process.
