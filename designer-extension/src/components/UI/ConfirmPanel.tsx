import { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { useId } from 'react';
import Button from './Button';
import { Heading, Paragraph } from '../Typography';

interface ConfirmPanelProps {
  /** Names the decision, e.g. "Uninstall Waterfall?" */
  title: string;
  /** What confirming will do, in full. The user has to be able to decide from this text alone. */
  children: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  confirmIcon?: IconDefinition;
  onConfirm: () => void;
  onCancel: () => void;
  /** True while the confirmed action runs, so neither control can fire twice */
  busy?: boolean;
}

/**
 * An in-panel confirmation for a destructive or breaking action.
 *
 * It replaces `confirm()`, which the Designer embeds in an iframe that may suppress native
 * dialogs — a suppressed dialog returns false, so the action would silently never run. This
 * renders inline instead: no portal, no overlay and no native dialog, so nothing about it can
 * be suppressed by the embedding frame.
 *
 * Focus moves to Cancel on mount rather than Confirm, so a stray Enter or Space on the button
 * that opened the panel cannot carry through into confirming. Escape cancels.
 */
export default function ConfirmPanel({
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  confirmIcon,
  onConfirm,
  onCancel,
  busy = false,
}: ConfirmPanelProps) {
  const titleId = useId();
  const bodyId = useId();

  return (
    <div
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || busy) return;
        e.stopPropagation();
        onCancel();
      }}
      className="bg-background2 border border-border2 rounded-lg p-3 mt-3"
    >
      <Heading level={5} id={titleId} className="mb-2">
        {title}
      </Heading>
      <Paragraph size="sm" id={bodyId} className="text-text2 mb-3">
        {children}
      </Paragraph>
      <div className="flex flex-row gap-2 justify-end">
        {/* autoFocus is what makes the role above announce the title and body: without focus
            moving in, a screen reader user would be told nothing when this appears. */}
        <Button autoFocus onClick={onCancel} size="sm" disabled={busy}>
          {cancelLabel}
        </Button>
        <Button onClick={onConfirm} size="sm" color="primary" icon={confirmIcon} disabled={busy}>
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}
