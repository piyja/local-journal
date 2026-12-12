# Agentic AI certification learning demo

This folder is the standalone demo repository. Everything in `entries.json` is fictional learning-journal content. The NVIDIA items are short source notes with links to official pages, not copied page text. The page also shows the certification's published exam-domain weights, checked 13 December 2026. Verify live exam availability, prerequisites, weights, and course details on NVIDIA's pages before planning or registering; the source page does not explain why its displayed domain percentages add to 98%.

## Preview the demo webpage

Run a small static server from this folder:

```sh
python3 -m http.server 4174
```

Open <http://127.0.0.1:4174/>. The page reads `entries.json` and draws an interactive graph connecting study journal entries and source notes to topics and moods. You can also open it through Stillnote at `/demo/`.

## Seed Stillnote

Start the Stillnote API, then run `../scripts/seed-demo.sh` from the main project. Seeding **replaces prior demo entries** marked with `isDemo: true`, leaving personal journal entries intact. It creates the source notes as browser-page entries so they appear in Stillnote's Saved pages section and its graph.

This demo repo contains no real learner journal or credentials. All entries are fictional examples for showcasing a possible study workflow.
