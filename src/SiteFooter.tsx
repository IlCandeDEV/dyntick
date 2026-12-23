import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Button } from "@astryxdesign/core/Button";
import { version as packageVersion } from "../package.json";
import { closeDialog, openDialog } from "./dialogMotion.ts";
import { Icon } from "./Icons.tsx";
import type { Messages } from "./i18n.ts";
import { browserStorage, readStorage, RELEASE_NOTES_VERSION_KEY, UPDATE_NOTICE_VERSION_KEY } from "./storage.ts";

type Release = { version: string; notes: string | null };
const buildVersion = import.meta.env.DYNTICK_VERSION ?? packageVersion;
const stableVersion = /^\d+\.\d+\.\d+$/;
const dockerUpdateCommand = "docker compose up -d --wait";

async function copyUpdateCommand(command: HTMLElement) {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(dockerUpdateCommand);
      return true;
    }
  } catch { /* Try copying the selected text when the clipboard API is blocked. */ }

  const selection = document.getSelection();
  if (!selection || !command.getClientRects().length) return false;
  const previous = Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index));
  const range = document.createRange();
  range.selectNodeContents(command);
  try {
    selection.removeAllRanges();
    selection.addRange(range);
    // The default self-hosted installation can be served over plain HTTP.
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    selection.removeAllRanges();
    for (const savedRange of previous) selection.addRange(savedRange);
  }
}

function isNewerVersion(version: string, previous: string) {
  if (!stableVersion.test(version) || !stableVersion.test(previous)) return false;
  const earlier = previous.split(".").map(Number);
  const difference = version.split(".").map((part, index) => Number(part) - earlier[index]).find((part) => part !== 0);
  return (difference ?? 0) > 0;
}

function isUpdate(previous: string | null, returning: boolean) {
  if (!previous || !stableVersion.test(previous)) return returning && stableVersion.test(buildVersion);
  return isNewerVersion(buildVersion, previous);
}

function rememberVersion(key: string, version: string) {
  const storage = browserStorage("localStorage");
  if (!storage) return false;
  try { storage.setItem(key, version); return true; }
  catch { return false; }
}

async function fetchRelease(path: string, signal: AbortSignal): Promise<Release | null> {
  try {
    const response = await fetch(path, { signal, priority: "low" });
    if (!response.ok) return null;
    const data = await response.json() as { version?: unknown; notes?: unknown } | null;
    return !signal.aborted && typeof data?.version === "string"
      ? { version: data.version, notes: typeof data.notes === "string" ? data.notes : null } : null;
  } catch { return null; }
}

export const SiteFooter = memo(function SiteFooter({ copy, returning, canShowUpdate, updateDialog }: {
  copy: Messages; returning: boolean; canShowUpdate: boolean; updateDialog: RefObject<HTMLDialogElement | null>;
}) {
  const [latest, setLatest] = useState<Release | null>(null);
  const [installed, setInstalled] = useState<Release | null>(null);
  const [autoRelease, setAutoRelease] = useState<Release | null>(null);
  const [pendingUpdate] = useState(() => isUpdate(readStorage(browserStorage("localStorage"), RELEASE_NOTES_VERSION_KEY), returning));
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed" | null>(null);
  const announced = useRef(false);
  const offeredVersion = useRef<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogTitle = useRef<HTMLHeadingElement>(null);
  const updateCommand = useRef<HTMLElement>(null);
  const displayRelease = autoRelease ?? latest;
  const availableVersion = latest && isNewerVersion(latest.version, buildVersion) ? latest.version : null;
  const showNotes = useCallback(() => {
    openDialog(dialog.current);
    dialogTitle.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const previous = readStorage(browserStorage("localStorage"), RELEASE_NOTES_VERSION_KEY);
    if (!pendingUpdate && stableVersion.test(buildVersion) && (!previous || !stableVersion.test(previous))) {
      rememberVersion(RELEASE_NOTES_VERSION_KEY, buildVersion);
    }
  }, [pendingUpdate]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      const release = await fetchRelease("/api/latest-release", controller.signal);
      if (controller.signal.aborted) return;
      if (pendingUpdate && !announced.current) {
        const current = release?.version === buildVersion && release.notes
          ? release : await fetchRelease("/api/installed-release", controller.signal);
        if (controller.signal.aborted) return;
        if (current?.version === buildVersion && current.notes) setInstalled(current);
      }
      if (release) setLatest(release);
    };
    void refresh();
    const interval = setInterval(refresh, 15 * 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [pendingUpdate]);

  useEffect(() => {
    if (!canShowUpdate || (!installed && !availableVersion)) return;
    const announce = () => {
      if (document.visibilityState !== "visible" || document.querySelector("dialog[open]")) return;
      if (installed && !announced.current) {
        announced.current = true;
        const previous = readStorage(browserStorage("localStorage"), RELEASE_NOTES_VERSION_KEY);
        if (isUpdate(previous, true) && rememberVersion(RELEASE_NOTES_VERSION_KEY, buildVersion)) {
          setAutoRelease(installed);
          return;
        }
      }

      if (!availableVersion) return;
      const previousOffer = readStorage(browserStorage("localStorage"), UPDATE_NOTICE_VERSION_KEY);
      const alreadyShown = [offeredVersion.current, previousOffer].some((version) =>
        version && stableVersion.test(version) && !isNewerVersion(availableVersion, version));
      if (alreadyShown) return;
      offeredVersion.current = availableVersion;
      openDialog(updateDialog.current);
      rememberVersion(UPDATE_NOTICE_VERSION_KEY, availableVersion);
    };
    announce();
    document.addEventListener("close", announce, true);
    document.addEventListener("visibilitychange", announce);
    return () => {
      document.removeEventListener("close", announce, true);
      document.removeEventListener("visibilitychange", announce);
    };
  }, [availableVersion, canShowUpdate, installed, updateDialog]);

  useLayoutEffect(() => { if (autoRelease) showNotes(); }, [autoRelease, showNotes]);

  async function copyDockerCommand() {
    if (!updateCommand.current) return;
    const copied = await copyUpdateCommand(updateCommand.current);
    if (updateDialog.current?.open && !updateDialog.current.hasAttribute("data-closing")) {
      setCopyStatus(copied ? "copied" : "failed");
    }
  }

  return <footer className="site-footer">
    <span>{copy.studentFooter}</span>
    <div className="site-footer-versions">
      <span>{copy.currentBuild} <strong className="site-footer-current">v{buildVersion}</strong></span>
      {latest ? (
        <button type="button" className="site-footer-release" aria-haspopup="dialog" aria-controls="release-notes"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            if (pendingUpdate && latest.version === buildVersion && latest.notes &&
              isUpdate(readStorage(browserStorage("localStorage"), RELEASE_NOTES_VERSION_KEY), true)) {
              announced.current = true;
              rememberVersion(RELEASE_NOTES_VERSION_KEY, buildVersion);
            }
            showNotes();
          }}>
          {copy.latestRelease} <strong className="site-footer-latest">v{latest.version}</strong>
        </button>
      ) : (
        <span>{copy.latestRelease} <strong className="site-footer-latest" title={copy.releaseUnavailable}>—</strong></span>
      )}
    </div>
    <div className="site-footer-actions">
      <a href="https://ko-fi.com/ilcandedev" target="_blank" rel="noopener noreferrer">
        <span className="button-label">{copy.supportProject}</span><Icon name="arrow" width="15" height="15" />
      </a>
      <a href="https://github.com/IlCandeDEV/dyntick" target="_blank" rel="noopener noreferrer">
        <span className="button-label">GitHub</span><Icon name="arrow" width="15" height="15" />
      </a>
    </div>
    <dialog ref={updateDialog} id="update-available" className="info-dialog" aria-labelledby="update-available-title"
      aria-describedby="update-docker-instructions update-docker-command update-docker-pinned"
      onClose={() => setCopyStatus(null)}
      onCancel={(event) => {
        event.preventDefault();
        closeDialog(event.currentTarget);
      }}>
      <h2 id="update-available-title">{copy.releaseNotes.updateAvailable}</h2>
      <div className="info-dialog-content">
        <p id="update-docker-instructions">{copy.releaseNotes.updateDocker}</p>
        <div>
          <div className="update-docker-command">
            <code id="update-docker-command" ref={updateCommand}>{dockerUpdateCommand}</code>
            <Button type="button" label={copy.releaseNotes.copyCommand} variant="secondary" isIconOnly
              className="secondary-icon-button update-docker-copy"
              icon={<Icon name={copyStatus === "copied" ? "check" : "copy"} />} onClick={copyDockerCommand} />
          </div>
          <p role="status" className="update-docker-copy-status">
            {copyStatus === "copied" ? copy.releaseNotes.commandCopied : copyStatus === "failed" ? copy.releaseNotes.copyCommandFailed : ""}
          </p>
        </div>
        <p id="update-docker-pinned">{copy.releaseNotes.updatePinned}</p>
      </div>
      <div className="info-dialog-actions" ref={(actions) => {
        const confirm = actions?.querySelector("button");
        if (confirm) confirm.autofocus = true;
      }}>
        <Button label={copy.releaseNotes.acknowledge} type="button" variant="primary" className="save-button"
          onClick={() => closeDialog(updateDialog.current)} />
      </div>
    </dialog>
    {displayRelease && <dialog ref={dialog} id="release-notes" className="info-dialog" aria-labelledby="release-notes-title"
      onClose={() => { if (autoRelease) setAutoRelease(null); }}
      onCancel={(event) => {
        event.preventDefault();
        closeDialog(event.currentTarget);
      }}>
      <h2 ref={dialogTitle} id="release-notes-title" tabIndex={-1}>{copy.releaseNotes.title} v{displayRelease.version}</h2>
      <div className="info-dialog-content release-notes-content">
        {displayRelease.notes ? <ReleaseNotesContent notes={displayRelease.notes} /> : <p>{copy.releaseUnavailable}</p>}
      </div>
      <div className="info-dialog-actions">
        <Button label={copy.releaseNotes.close} type="button" variant="primary" className="save-button" onClick={() => closeDialog(dialog.current)} />
      </div>
    </dialog>}
  </footer>;
});

function ReleaseNotesContent({ notes }: { notes: string }) {
  // Published Dyntick notes use an introduction followed by Markdown bullets.
  return notes.split(/\r?\n(?:[ \t]*\r?\n)+/).map((block, index) => {
    const lines = block.split(/\r?\n/);
    return lines.every((line) => line.startsWith("- ")) ? (
      <ul key={index} role="list">
        {lines.map((line, bullet) => <li key={bullet}>{line.slice(2)}</li>)}
      </ul>
    ) : <p key={index}>{block}</p>;
  });
}
