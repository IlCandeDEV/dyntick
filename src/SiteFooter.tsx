import { memo, useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { closeDialog, openDialog } from "./dialogMotion.ts";
import { Icon } from "./Icons.tsx";
import type { Messages } from "./i18n.ts";

export const SiteFooter = memo(function SiteFooter({ copy }: { copy: Messages }) {
  const [latest, setLatest] = useState<{ version: string; notes: string | null } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch("/api/latest-release", { signal: controller.signal });
        if (!response.ok) return;
        const data = await response.json() as { version: string | null; notes?: unknown };
        if (!controller.signal.aborted && typeof data.version === "string") {
          setLatest({ version: data.version, notes: typeof data.notes === "string" ? data.notes : null });
        }
      } catch { /* The installed version stays available offline. */ }
    };
    void refresh();
    const interval = setInterval(refresh, 15 * 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return <footer className="site-footer">
    <span>{copy.studentFooter}</span>
    <div className="site-footer-versions">
      <span>{copy.currentBuild} <strong className="site-footer-current">v{import.meta.env.DYNTICK_VERSION}</strong></span>
      {latest ? (
        <button type="button" className="site-footer-release" aria-haspopup="dialog" aria-controls="release-notes"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            openDialog(dialog.current);
            dialogTitle.current?.focus({ preventScroll: true });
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
    {latest && <dialog ref={dialog} id="release-notes" className="info-dialog" aria-labelledby="release-notes-title"
      onCancel={(event) => {
        event.preventDefault();
        closeDialog(event.currentTarget);
      }}>
      <h2 ref={dialogTitle} id="release-notes-title" tabIndex={-1}>{copy.releaseNotes.title} v{latest.version}</h2>
      <div className="info-dialog-content release-notes-content">
        {latest.notes ? <ReleaseNotesContent notes={latest.notes} /> : <p>{copy.releaseUnavailable}</p>}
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
