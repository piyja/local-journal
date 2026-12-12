# Stillnote

**A private, local-first journal that turns reflections into a small, explorable knowledge graph.** Stillnote stores journal entries in Relate and connects entries to topics and moods, so you can explore how those ideas appear across time.

## Use case

People often remember a single journal entry but lose the patterns across many entries. Stillnote keeps entries on the user's own machine and demonstrates how connected context can make those patterns easier to explore. The graph links `JournalEntry` nodes to `Topic` nodes with `ABOUT` relationships and to `Mood` nodes with `FELT` relationships. The included fictional demo data makes these connections visible without using anyone's private writing.

## How it uses Relate

- **Mode:** directory-backed persistent store.
- **Why this mode:** Relate runs in process inside the local Node.js API, with no database server to install or operate. A directory store survives restarts and can be inspected with Relate's CLI and MCP tools.
- **What the graph models:** journal entries, topics, moods, and the `ABOUT` and `FELT` relationships. The demo seeder creates fictional study reflections and source notes with those links. For new entries, users can add comma-separated topics and a mood; these become graph relationships when the entry is saved.
- **Relate integration:** the API opens the database with `Database.open(...)`, writes with parameterized Cypher, and serves graph-derived topic and mood summaries. You can also connect an MCP client in read-only live mode.

## Setup and run

Requirements: Node.js 18 or newer and npm.

```sh
git clone <your-public-repository-url>
cd <repository-directory>
npm install
npm run user:add -- user1
npm run dev
```

Open the Vite URL (normally <http://127.0.0.1:5173>). Keep the terminal running while you use the app. Entries are saved to the local API and remain in Relate's store after the app stops.

To build and run the production version locally:

```sh
npm run build
NODE_ENV=production npm start
```

The production server listens on port `3001` by default and binds to `127.0.0.1`. Set `PORT` to choose another port. To reach it from the private Wi-Fi, follow [LAN setup](#open-stillnote-on-your-private-wi-fi) below.

## Set up separate user journals

Stillnote runs one web server and selects a separate Relate database and image folder for each username. Usernames are normalized to lowercase, with no spaces. Create only `user1` for the first demonstration:

```sh
npm run user:add -- user1
```

The account list is stored in ignored `data/accounts.json`; choosing an enabled username creates an HttpOnly, SameSite session cookie. The server checks this account list when a user signs in, so adding a user does not require restarting. Create `user1` once; the store is created on first sign-in:

```text
data/users/user1/journal/
```

Each user's saved images are kept under that user's own `media/` directory. Back up each user's directory separately, along with `data/accounts.json` and `data/session-secret`.

To add another account later, run `npm run user:add -- userb`. Userb will get a different store at `data/users/userb/journal/`.

**Temporary demo limitation:** there is no password yet. Anyone who can reach the app can type an enabled username and access that account. The separate databases prevent entries from being mixed, but a username alone cannot keep one Wi-Fi user out of another account. Keep only `user1` enabled for the proof-of-concept; add password authentication before enabling userb or putting sensitive entries on a shared network.

If you already have the older `data/journal/` store, stop Stillnote before copying it into `data/users/user1/journal/`. Keep a backup of the old directory and make sure the destination does not already exist. This assigns the old journal to user1; later users receive fresh, empty stores.

## Open Stillnote on your private Wi-Fi

Use the production build on the host computer. On Linux with systemd, make sure `user1` has been created, then install the auto-start service:

```sh
npm run user:add -- user1
./scripts/install-service.sh
```

The service builds Stillnote, listens on all host interfaces at `0.0.0.0:3001`, restarts after a crash, and starts at boot. The installer enables systemd user lingering where possible so it can start before you sign in. Check it with `systemctl --user status stillnote.service`; after code changes use `./scripts/restart-service.sh`. To remove auto-start without deleting journal data, run `./scripts/uninstall-service.sh`.

For a one-time run without the service, use `HOST=0.0.0.0 npm start` after `npm run build`, or `HOST=0.0.0.0 ./scripts/start.sh`. The start script listens on all interfaces by default.

Find the host computer's Wi-Fi IPv4 address:

- **Windows:** run `ipconfig` and look for the IPv4 address under the Wi-Fi adapter.
- **macOS:** run `ipconfig getifaddr en0`.
- **Linux:** run `hostname -I` and use the address on your private Wi-Fi subnet.

On another device connected to the same **private** Wi-Fi, open `http://<host-ip>:3001`, replacing `<host-ip>` with that address, for example `http://192.168.1.40:3001`. This uses a numeric LAN address; `.local` names and router port forwarding are not required.

### Router settings

You usually do not need to open a port in the router. Same-network traffic stays inside your home network. In the router's admin page, use these settings if the devices cannot connect:

1. Make sure both devices are on the same main/private Wi-Fi network. Guest Wi-Fi often blocks devices from reaching each other.
2. Look for **AP isolation**, **client isolation**, or **wireless isolation**. Turn it off for the trusted private network if it prevents your devices from communicating. Keep guest-network isolation on.
3. Optionally add a **DHCP reservation** for the host computer in the router's connected-devices or LAN settings. This keeps its Wi-Fi IP address stable. Router menus vary; the reservation is optional because you can also check the host's address when needed.
4. Do **not** create a port-forwarding rule or expose port 3001 to the internet.

The router's admin address is usually shown as the **Default Gateway** in your device's Wi-Fi/network details. Use that address in a browser to open the router settings.

### Host firewall

Allow inbound TCP port `3001` on the **Private** network profile only. Restrict the allowed remote address to your local subnet if your firewall offers that option.

- **Windows Defender Firewall:** open _Windows Defender Firewall with Advanced Security_ → _Inbound Rules_ → _New Rule_ → _Port_ → TCP `3001` → _Allow the connection_ → select **Private** only. Name the rule “Stillnote private Wi-Fi”.
- **macOS:** when macOS asks whether Node may accept incoming connections, choose **Allow**. Review _System Settings → Network → Firewall → Options_ if it was previously blocked.
- **Linux with UFW:** find your subnet and replace the example below to match it, then run `sudo ufw allow from 192.168.1.0/24 to any port 3001 proto tcp`.

Sign in on each device as `user1`. Changes saved from one device are sent to the other open Stillnote pages for that same journal. When userb is added, each username will select its own database and updates will be sent only to that username's open pages; add password authentication first if those users must be private from each other.

Stop a manually started host server with `./scripts/stop.sh`, or stop the auto-start service with `systemctl --user stop stillnote.service`. The service starts again on reboot; disable it with `systemctl --user disable --now stillnote.service` if you want to keep it stopped.

**Network privacy:** HTTP on a home LAN does not encrypt journal traffic. Use a trusted WPA2/WPA3 network for a local demonstration. Since this first `user1` setup has no password, any device that can reach the app can open that journal. For sensitive journals or additional users, add password authentication and HTTPS (or use a private VPN) before enabling wider access; set `COOKIE_SECURE=1` when HTTPS terminates in front of Stillnote. Do not use this plain-HTTP setup on public or shared Wi-Fi.

## Edit your entries

Select a journal entry or saved page, then choose **Edit** on its card. Change its title, date, and text, then save. Its page link, images, and graph connections remain attached.

## Try the connected demo

With Stillnote running, seed the fictional Agentic AI study journal and its topic and mood relationships in the account you choose:

```sh
./scripts/seed-demo.sh
```

Seeding replaces only entries previously marked as demo content; personal journal entries are kept. The current demo is a fictional Agentic AI certification learning journal with linked NVIDIA source notes. Browse its interactive graph at <http://127.0.0.1:3001/demo/> (or `/demo/` from the Vite app). The standalone demo lives in its own Git repository under `demo/`. Add optional topics and a mood to your own entries to create graph links. With the server running, inspect insights with:

```sh
curl -c /tmp/stillnote-cookies -H 'Content-Type: application/json' -d '{"username":"user1"}' http://127.0.0.1:3001/api/auth/login
curl -b /tmp/stillnote-cookies http://127.0.0.1:3001/api/insights/topics
curl -b /tmp/stillnote-cookies http://127.0.0.1:3001/api/insights/moods
```

You can also query entries about agent architecture in Relate:

```cypher
MATCH (entry:JournalEntry {isDemo: true})-[:ABOUT]->(topic:Topic {name: 'Agent architecture'})
RETURN entry.entryDate AS date, entry.title AS title, entry.body AS note
ORDER BY date DESC
```

Compare topics and moods:

```cypher
MATCH (entry:JournalEntry)-[:ABOUT]->(topic:Topic),
      (entry)-[:FELT]->(mood:Mood)
RETURN topic.name AS topic, mood.name AS mood, count(entry) AS entries
ORDER BY topic, entries DESC
```

## Where the data lives

Each user's persistent Relate store is under `data/users/<username>/journal/`, created on first sign-in. Set `RELATE_DATA_ROOT` to move the user data root. The account list, session key, stores, and media are local and ignored by Git.

## Save browser pages and images

The optional Manifest V3 extension works in both Brave and Chrome on the host computer. In this passwordless demo it saves to `user1`; its API requests use the local Stillnote server. To install it, open `brave://extensions` or `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select this repository's `extension/` folder. Pin the Stillnote Page Saver icon if you want it next to the address bar.

On a regular web page, open the extension. It immediately shows the page title and available file types, then offers one **Save page** button. It saves readable text and up to six large images automatically (JPEG, PNG, WebP, GIF, and AVIF, up to 8 MB each). The browser asks for access to image sites when needed; if you decline, it still saves text. PDF, audio, video, and document links are shown as available links, but their file contents are not downloaded. Browser-internal pages such as `chrome://` cannot be captured.

After updating the project, open `chrome://extensions` or `brave://extensions` and press **Reload** on the unpacked Stillnote extension.

Before saving, the extension checks whether that URL is already in **Saved pages**. It removes URL fragments when comparing. An existing page shows **Already saved** and disables Save. The API also prevents duplicate entries if two save requests arrive at once.

The page text and image files stay on this device. Image files are written under `data/users/<username>/media/`; Relate stores an `ImageAsset` node for each saved image, including its local filename, source URL, alt text, format, and byte count, linked from its journal entry with `CONTAINS`. Stillnote serves those local files back to the journal UI. The extension supports JPEG, PNG, WebP, GIF, and AVIF images up to 8 MB each.

For a shareable judge walkthrough, run `./scripts/seed-demo.sh`, open `/demo/`, and follow the graph from the fictional study journal to its topic and mood nodes and the two linked NVIDIA source notes. The demo repo contains short source summaries and official links, not full copies of NVIDIA pages. Recheck exam availability, prerequisites, and course details on NVIDIA's site. The seeder is in `server/index.ts`; its repeatable command is `scripts/seed-demo.sh`.

## Voice journaling

Choose **Set up voice dictation** below the journal text box, enter a Hugging Face model ID, and download it. The model must support automatic speech recognition and include ONNX weights compatible with Transformers.js. Stillnote downloads the model from Hugging Face, caches it in this browser, and runs inference locally with Transformers.js and ONNX Runtime Web. The mic stays disabled until the selected model loads successfully. Large models can take time and storage; the setup panel reports download progress. Use a public model repository; private or gated repositories are not supported by this UI.

After setup, select the mic to record and select it again to transcribe. Stillnote does not send recordings to its API or save audio; transcription happens in the browser. The browser may need to download model files from Hugging Face during setup, and cached model files can be removed through the browser's site storage settings. Only choose models you trust and review the model's Hugging Face page and license before downloading. See [Transformers.js installation](https://huggingface.co/docs/transformers.js/installation), [ASR pipeline examples](https://huggingface.co/docs/transformers.js/api/pipelines#automaticspeechrecognitionpipeline), and [model caching behavior](https://huggingface.co/docs/transformers.js/en/pipelines).

## Ask your journal with Codex CLI

### A useful first use case

At the end of the day, ask Codex to read the journal entries and pages saved from the browser, order them by time, and write a short “what I did and what I learned” recap. It can connect an article you saved to a thought you wrote afterward, surface recurring topics and moods from the Relate graph, and cite dates, titles, and source links so you can check each observation. It should separate direct evidence from interpretation and say when the journal has no supporting entry.

For a longer review, ask it to compare a recent week or month with an earlier period, identify which topics recur, and point to the entries behind each pattern. Demo entries have `isDemo: true`; tell Codex to exclude them when reviewing personal history.

### Try it in the morning

The official Relate CLI and Codex CLI are installed on this device, and `stillnote` is already registered as a read-only MCP server. To try it, start Stillnote and leave it running, open a terminal in this repository, run `codex`, then enter `/mcp` to confirm that Stillnote is connected. The Codex server follows new journal saves while Stillnote is running; Relate exposes `get_schema` and `read_cypher`, with no write tool.

For setup on another device, install the official [Relate CLI](https://relatedb.ai/docs/get-started/agent-quickstart/) and [Codex CLI](https://learn.chatgpt.com/docs/cli), start Stillnote, then add the MCP server from this repository directory:

```sh
codex mcp add stillnote -- relate serve --database "$PWD/data/users/user1/journal" --read-only=live --mcp stdio
codex mcp list
```

See the [Relate MCP guide](https://relatedb.ai/docs/guides/serve/mcp/) and [Codex MCP configuration guide](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).

Try this prompt:

> Review my personal entries from today, including saved web pages. Give me a chronological recap, three themes, and one question I may want to reflect on tomorrow. Exclude demo entries. Cite each point with its entry date, title, and page link when available. Separate facts from interpretations, and do not infer a mood unless I recorded one.

For a wider look, ask:

> Summarize my personal journal and saved pages across all available history. Group observations by topic and time period, include a few representative dates and titles for each pattern, and tell me what the data cannot support. Exclude demo entries and do not invent missing details.

### How the agent reads the database

The Stillnote API keeps the directory-backed Relate store open for writing. Relate's `--read-only=live` MCP mode lets Codex see those commits without taking the writer lease. The agent can inspect the graph schema and query entries and relationships with Cypher, but this configuration cannot modify the database. Keep queries focused and bounded; asking for every full page at once can send a large amount of text into the model context.

The graph currently connects `JournalEntry` nodes to `Topic` and `Mood` nodes; browser entries carry a `sourceUrl`, and saved images are linked as `ImageAsset` nodes. This gives Codex the dates, themes, feelings, reading, and source evidence needed for a recap.

### A practical next-step plan

1. **Prototype with Codex CLI and read-only MCP.** Refine the daily recap prompt and check its dates, sources, and conclusions against your own entries.
2. **Add curated journal tools to Stillnote.** Once the useful questions are clear, provide narrow operations such as `search_entries`, `daily_timeline`, and `topic_history` rather than exposing arbitrary write access.
3. **Add an in-app AI briefing.** Let an agent retrieve a small set of relevant entry text plus graph context, return a cited summary, and only save that summary if the user chooses. Add image descriptions or visual search later if they prove useful.

Codex runs its model through the account or API configuration you choose. The Relate database remains local, but the entry text and query results Codex needs are sent to that model for the answer. Start with fictional demo data if you do not want personal writing included in a request.

## Project structure

- `src/` — React and TypeScript journal interface.
- `server/index.ts` — local API, Relate store initialization, Cypher queries, and fictional demo seeder.
- `extension/` — Chrome and Brave extension popup for one-click saving page text and images, with file availability and duplicate status.
- `demo/` — separate standalone Git repository for the fictional Agentic AI learning journal, source notes, and interactive graph webpage.
- `scripts/` — local start, stop, and demo-seeding helpers.
- `data/users/<username>/journal/` — separate persistent Relate directory per account (created at runtime; ignored by Git).

Stillnote does not upload entries to a hosted service. Back up `data/users/<username>/` separately for each account.
