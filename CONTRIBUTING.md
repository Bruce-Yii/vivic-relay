# Working together

Pick one acceptance check from [the roadmap](ROADMAP.md). Open an issue with a reproducible case and the expected outcome. Use a branch or fork, then submit a pull request against main. Include the commands you ran, what happened, and the limitations of your test.

Run the checks in the [README](README.md). For UI changes include the correction and cancellation paths. For Jira changes use synthetic data in a disposable project. Test as both an authorized and a restricted user. Keep the placeholder app ID and omit tokens, pairing codes, recordings, private URLs, screenshots of real work and local Forge state.

Source for the meeting UI lives in `src/forge-app/src/live`. After edits run `node scripts/build-meeting.mjs` from `src/forge-app` and include the generated resource. Update the roadmap only when the associated evidence exists.
