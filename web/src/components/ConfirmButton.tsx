import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface ConfirmButtonProps {
  /** The text of the button that asks. */
  label: string;
  /** The question, as the heading of the dialog. */
  title: string;
  /** What will happen, in the dialog. */
  children: ReactNode;
  /** The text of the button that goes ahead. */
  confirmLabel: string;
  onConfirm: () => Promise<unknown> | unknown;
  disabled?: boolean;
  /** Called when the dialog opens: as to read what the dialog is to say. */
  onOpen?: () => void;
  /** The button that goes ahead is disabled: what it would do is not known yet. */
  confirmDisabled?: boolean;
  /** 0.9.17: more of the label, for a screen reader alone, as whom a Remove of a row is of. */
  hiddenLabel?: string;
  /** The button that asks is not red: others beside it do the same act at once (P-396). */
  plain?: boolean;
}

/**
 * 0.9.26: the question, with each word that holds a hyphen, as a contract's number, kept
 * whole on one line where it fits (P-381 (5)). 0.9.27: every dialog that asks first draws
 * its question by it (P-385 (2)).
 */
export function keptWhole(title: string): ReactNode[] {
  let at = 0;
  return title.split(/(\S*-\S*)/).map((part) => {
    const key = at;
    at += part.length;
    return part.includes("-") ? (
      <span key={key} className="whole">
        {part}
      </span>
    ) : (
      part
    );
  });
}

/**
 * A button for something that cannot be undone: it asks first, in a modal dialog. The dialog
 * stands at the end of the page, and not beside the button, which most often is in a paragraph:
 * HTML allows no dialog there (P-411).
 */
export function ConfirmButton(props: ConfirmButtonProps) {
  const { label, title, children, confirmLabel, onConfirm, disabled } = props;
  const { onOpen, confirmDisabled = false, hiddenLabel, plain = false } = props;
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  // 0.9.20: the dialog gives the focus back to the button as it closes, which is lost where
  // the button is disabled while the change is sent. Once it has been answered, and where
  // nothing else has taken the focus, the button has it: as after a refusal.
  const [answered, setAnswered] = useState(0);
  useEffect(() => {
    if (answered === 0) return;
    const now = document.activeElement;
    if (now === null || now === document.body) opener.current?.focus();
  }, [answered]);

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      dialog.current?.close();
      setAnswered((count) => count + 1);
    }
  }

  return (
    <>
      <button
        type="button"
        ref={opener}
        className={plain ? undefined : "t-danger"}
        disabled={disabled}
        onClick={() => {
          onOpen?.();
          dialog.current?.showModal();
        }}
      >
        {label}
        {hiddenLabel && <span className="visually-hidden"> {hiddenLabel}</span>}
      </button>
      {createPortal(
        <dialog ref={dialog} aria-labelledby={`${id}-title`}>
          <h2 id={`${id}-title`}>{keptWhole(title)}</h2>
          <div className="dialog-body">{children}</div>
          <p className="actions">
            <button type="button" onClick={() => dialog.current?.close()} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className="t-danger"
              onClick={confirm}
              disabled={busy || confirmDisabled}
            >
              {confirmLabel}
            </button>
          </p>
        </dialog>,
        document.body,
      )}
    </>
  );
}
