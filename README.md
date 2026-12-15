# Stillnote

Stillnote is a private, local-first journal for noticing patterns across your entries. Write a reflection, add a few topics and a mood, then use the graph to revisit connected thoughts over time. Entries and graph data are stored on the computer running Stillnote.

## Start the journal

Install Node.js 18 or newer, then on the host computer run:

```sh
npm install
npm run user:add -- user1
./scripts/start.sh
```

The start script builds and launches Stillnote on port `3001`, listening on the host's network interfaces. Open <http://127.0.0.1:3001> on that computer and sign in as `user1`. The first run creates that user's journal store under `data/users/user1/journal/`.

## Open it from another device on your network

1. Find the host computer's private Wi-Fi address: `ipconfig` on Windows, `ipconfig getifaddr en0` on macOS, or `hostname -I` on Linux.
2. On a device connected to the same private Wi-Fi, open `http://<host-ip>:3001` (for example, `http://192.168.1.40:3001`) and sign in as `user1`.
3. If it cannot connect, allow inbound TCP port `3001` on the host firewall's private network profile and check that guest Wi-Fi or client isolation is not blocking local devices.

No router port forwarding is needed. The connection uses plain HTTP, and this first setup has no password: anyone who can reach the app can open the enabled journal. Use a trusted private network; do not expose the port to the internet or use this setup for sensitive writing on a shared network.

## How the graph helps you understand your thoughts

Add consistent topic names and a mood when saving or editing entries. Stillnote links each entry to its topics and mood, so the graph can show which entries share a theme, how a topic appears at different times, and which moods you recorded alongside it. These links help you explore your own notes; they do not infer feelings you did not record.

Stillnote can also find themes that you did not label the same way. Choose **Rebuild graph** to run the local embedding model, `onnx-community/all-MiniLM-L6-v2-ONNX`, over entry titles and text. Longer entries are split into overlapping chunks; their vectors are combined, and similar entries are linked and grouped into semantic clusters. This can connect related ideas even when the wording or topic labels differ. Review the entries in a cluster as prompts for reflection, not as conclusions about you.

The model files are downloaded from Hugging Face on first use and cached under `data/models/transformers/`. Embeddings are computed by Stillnote on the host computer; entry text is not sent to an embedding API. Rebuild the graph after adding entries to refresh similarity links and clusters.

For a fictional example, open **Demo** in the app or visit <http://127.0.0.1:3001/demo/>. The demo data is separate from your personal journal.
