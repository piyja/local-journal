const pageTitle = document.querySelector("#page-title");
const pageHost = document.querySelector("#page-host");
const fileSummary = document.querySelector("#file-summary");
const fileNote = document.querySelector("#file-note");
const saveButton = document.querySelector("#save");
const status = document.querySelector("#status");
const entryApi = "http://127.0.0.1:3001/api/entries";
const mediaApi = "http://127.0.0.1:3001/api/media";
const maxTextLength = 45_000;
const maxImages = 6;
let pageCapture;
let imageCandidates = [];
let requiredImageOrigins = [];

void preparePage();

async function preparePage() {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });
    if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
      throw new Error("Open a regular webpage to save it.");
    }

    const [capture] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (limit) => {
        const allImages = Array.from(document.images)
          .filter(
            (image) =>
              image.complete &&
              image.naturalWidth >= 160 &&
              image.naturalHeight >= 100,
          )
          .map((image) => ({
            url: image.currentSrc || image.src,
            alt: image.alt || "",
            width: image.naturalWidth,
            height: image.naturalHeight,
          }))
          .filter((image) => /^https?:\/\//i.test(image.url))
          .filter(
            (image, index, list) =>
              list.findIndex((other) => other.url === image.url) === index,
          );

        const fileKinds = new Map();
        const extensions = {
          pdf: "PDF",
          epub: "eBook",
          doc: "Documents",
          docx: "Documents",
          odt: "Documents",
          rtf: "Documents",
          xls: "Spreadsheets",
          xlsx: "Spreadsheets",
          csv: "Spreadsheets",
          ppt: "Presentations",
          pptx: "Presentations",
          mp4: "Video",
          mov: "Video",
          webm: "Video",
          m4v: "Video",
          mp3: "Audio",
          wav: "Audio",
          m4a: "Audio",
          ogg: "Audio",
        };
        const linkedFiles = Array.from(
          document.querySelectorAll(
            "a[href], video[src], audio[src], source[src], iframe[src], object[data], embed[src]",
          ),
        )
          .map((element) =>
            element instanceof HTMLAnchorElement
              ? element.href
              : element.getAttribute("src") ||
                element.getAttribute("data") ||
                "",
          )
          .map((href) => {
            try {
              return new URL(href, location.href).href;
            } catch {
              return "";
            }
          })
          .filter(Boolean)
          .filter((url, index, list) => list.indexOf(url) === index);
        for (const href of linkedFiles) {
          try {
            const extension = new URL(href).pathname
              .match(/\.([a-z0-9]+)$/i)?.[1]
              ?.toLowerCase();
            const kind = extension ? extensions[extension] : undefined;
            if (kind) fileKinds.set(kind, (fileKinds.get(kind) || 0) + 1);
          } catch {
            /* Ignore malformed links. */
          }
        }

        return {
          title: document.title || location.hostname,
          sourceUrl: location.href,
          text: document.body?.innerText ?? "",
          totalImages: allImages.length,
          images: allImages.slice(0, limit),
          linkedFiles: Array.from(fileKinds, ([kind, count]) => ({
            kind,
            count,
          })),
        };
      },
      args: [maxImages],
    });

    if (!capture?.result?.text?.trim())
      throw new Error("This page has no readable text to save.");
    pageCapture = capture.result;
    imageCandidates = pageCapture.images;
    requiredImageOrigins = [
      ...new Set(
        imageCandidates.map((image) => `${new URL(image.url).origin}/*`),
      ),
    ];

    pageTitle.textContent = pageCapture.title;
    pageHost.textContent = new URL(pageCapture.sourceUrl).hostname;
    renderFileSummary();
    fileNote.textContent = pageCapture.linkedFiles.length
      ? "Saves page text and images. Other file types stay as page links."
      : "Saves page text and supported images locally.";

    const lookupResponse = await fetch(
      `${entryApi}/lookup?sourceUrl=${encodeURIComponent(pageCapture.sourceUrl)}`,
      { headers: { "X-Stillnote-User": "user1" } },
    );
    const lookup = await lookupResponse.json().catch(() => ({}));
    if (!lookupResponse.ok)
      throw new Error(
        lookup.error ?? `Stillnote returned ${lookupResponse.status}.`,
      );

    if (lookup.exists) {
      saveButton.textContent = "Already saved";
      saveButton.disabled = true;
      status.textContent = "Already saved";
    } else {
      saveButton.textContent = "Save page";
      saveButton.disabled = false;
      status.textContent = "Ready";
    }
  } catch (error) {
    saveButton.textContent = "Unavailable";
    saveButton.disabled = true;
    status.classList.add("error");
    status.textContent =
      error instanceof Error ? error.message : "Could not read this page.";
  }
}

function renderFileSummary() {
  const pills = [];
  if (pageCapture.totalImages > 0) {
    const count = pageCapture.totalImages;
    pills.push({
      label: `${count} ${count === 1 ? "image" : "images"}${count > maxImages ? ` · saves ${maxImages}` : ""}`,
      muted: false,
    });
  }
  pageCapture.linkedFiles.forEach(({ kind, count }) => {
    pills.push({
      label: `${count} ${count === 1 ? kind.toLowerCase() : `${kind.toLowerCase()} links`}`,
      muted: true,
    });
  });
  if (pills.length === 0) pills.push({ label: "No linked files", muted: true });
  fileSummary.replaceChildren(
    ...pills.map(({ label, muted }) => {
      const pill = document.createElement("span");
      pill.className = `file-pill${muted ? " muted" : ""}`;
      pill.textContent = label;
      return pill;
    }),
  );
}

saveButton.addEventListener("click", async () => {
  if (!pageCapture || saveButton.disabled) return;
  saveButton.disabled = true;
  saveButton.textContent = "Saving…";
  status.classList.remove("error");
  status.textContent = "";

  try {
    let canReadImages = true;
    if (requiredImageOrigins.length) {
      canReadImages = await chrome.permissions.request({
        origins: requiredImageOrigins,
      });
    }

    const pageText = pageCapture.text.trim();
    const body =
      pageText.length > maxTextLength
        ? `${pageText.slice(0, maxTextLength)}\n\n[Page text shortened for this quick capture.]`
        : pageText;
    const pageResponse = await fetch(entryApi, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Stillnote-User": "user1",
      },
      body: JSON.stringify({
        title: pageCapture.title.slice(0, 160),
        body,
        sourceUrl: pageCapture.sourceUrl,
      }),
    });
    const entry = await pageResponse.json().catch(() => ({}));
    if (!pageResponse.ok)
      throw new Error(
        entry.error ?? `Stillnote returned ${pageResponse.status}.`,
      );

    let savedImages = 0;
    let imageFailures = 0;
    if (canReadImages) {
      for (const image of imageCandidates) {
        try {
          const imageResponse = await fetch(image.url, { credentials: "omit" });
          if (!imageResponse.ok) throw new Error("Image fetch failed.");
          const blob = await imageResponse.blob();
          if (
            ![
              "image/jpeg",
              "image/png",
              "image/webp",
              "image/gif",
              "image/avif",
            ].includes(blob.type) ||
            blob.size > 8 * 1024 * 1024
          ) {
            throw new Error("Unsupported or oversized image.");
          }
          const saved = await fetch(
            `${mediaApi}?entryId=${encodeURIComponent(entry.id)}`,
            {
              method: "POST",
              headers: {
                "Content-Type": blob.type,
                "X-Stillnote-User": "user1",
                "X-Source-Url": image.url,
                "X-Alt-Text": image.alt.slice(0, 500),
              },
              body: blob,
            },
          );
          if (!saved.ok) throw new Error("Image save failed.");
          savedImages += 1;
        } catch {
          imageFailures += 1;
        }
      }
    }

    saveButton.textContent = "Saved ✓";
    status.textContent =
      !canReadImages && imageCandidates.length
        ? "Saved · images skipped"
        : imageFailures
          ? `Saved · ${savedImages}/${imageCandidates.length} images`
          : savedImages
            ? `Saved · ${savedImages} images`
            : "Saved";
  } catch (error) {
    saveButton.textContent = "Save page";
    saveButton.disabled = false;
    status.classList.add("error");
    status.textContent =
      error instanceof Error ? error.message : "Could not save this page.";
  }
});
