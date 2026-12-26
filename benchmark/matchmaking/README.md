# Matchmaking examples

These check who Sourceful suggests for a task. Run them with `npm run matchmaking:bench`. It needs no database, model or key.

## Add an example

1. Add the task as `fixtures/tasks/<id>.json`. If someone has already said no to it, list them in `declinedUserIds`.
2. Add the answer as `fixtures/expected/<id>.json`: `propose` with a `proposedUserId`, or `wait`. Say why in `why`.
3. If you need someone new, add them to `fixtures/candidates.json`. Everyone there is in every example, so check that the other answers still hold.

Decide on the answer before you run it. It should be what a thoughtful person would say, even if Sourceful disagrees today. Invent every person and organization, search the web to make sure an organization's name isn't taken, and use `example.com` addresses.

## Short profiles

`fixtures/short-profiles.json` holds tasks with two profiles of a few words: one that fits and one that doesn't, though it shares a word with the task. Each person is tried alone, once as written and once with the CV in that file added, and the answer has to be the same. A few words often can't tell the two apart, so many of these are listed as known misses: `fits` if we don't ask someone we should, `doesNotFit` if we ask someone we shouldn't.

## Known misses

When a matchmaker gets an example wrong and we aren't fixing it yet, record the exact wrong answer it gives today in `knownMisses`:

```json
"knownMisses": { "rules-v0.1": { "decision": "wait" } }
```

Add `proposedUserId` when it proposes someone. The miss still shows in the results, but doesn't fail the run. Any other wrong answer does, even on the same example. Once a matchmaker gets a known miss right, the run asks you to take it off the list.
