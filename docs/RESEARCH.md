# Research use, ethics and data

## Current state: no data collection

* The prototype **does not record, store or transmit any data**. There are no cookies, analytics, network calls or local storage.
* The game calls `research.log(type, payload)` at meaningful moments, but the only shipped sink is `NullSink`, which drops every event (`src/research/events.ts`, `DATA_COLLECTION_ENABLED = false`).
* `?debugEvents=1` echoes events to the local developer console only. This is for development and keeps nothing.

## Events that are already instrumented (dropped today)

| Event | When | Construct it could inform |
|---|---|---|
| `session_start` | page load | session metadata (condition placeholder) |
| `mode_change` | foot ↔ board ↔ car ↔ ship | activity choice, switching |
| `area_enter` | entering a named zone | exploration, time allocation |
| `shard_collected` | collectible picked up | exploration/curiosity |
| `blade_toggle`, `blade_attack`, `force_push`, `bolt_deflected` | blade combat | aggression vs. defence, approach/avoid |
| `enemy_defeated`, `player_down` | combat outcomes | performance, risk |
| `skate_line`, `skate_bail` | trick landed / failed | risk-taking, persistence after failure |
| `lap_complete`, `track_limits` | circuit | rule compliance, performance |
| `ship_takeoff`, `ship_landed`, `ship_destroyed` | flight | exploration, risk |

## Before any data collection (checklist)

1. **Ethics approval** (IRB/ethics board) for the exact study protocol and data list.
2. **Informed-consent screen** inside the game *before* any logging starts. Include withdrawal and deletion rights and contact details.
3. **Data minimisation:** pseudonymous participant IDs, no free text, no IP logging, coarse positions where possible.
4. **GDPR** (if you're in the EU): legal basis, data protection impact assessment if needed, storage location and retention period, processor agreements.
5. **Sink implementation:** add a `ConsentedHttpSink` that buffers events and POSTs them to an institutional server. Enable it *only* after consent (and keep the `NullSink` as the default in the public repo).
6. **Condition assignment:** `?condition=` is already parsed (not used). Add a mapping from condition → world variables (e.g. enemy presence, NPC behaviour, rule signage).
7. **Pre-registration** of hypotheses and analyses (e.g. OSF).
8. **Open science:** because the code is AGPL-3.0 and the world is deterministic (seeded), other labs can replicate your exact environment.

## Design notes for valid studies

* The island is procedurally generated from fixed seeds, so every participant sees the same world.
* Avoid real places and franchise art, which reduces familiarity and brand confounds.
* Activity zones are spatially separated, so choosing an activity means travelling to it, which is itself a measurable decision.
* Pausing happens automatically when the pointer lock is released (useful for attention checks).
