import { CalloutContainer, type CalloutType } from "fumadocs-ui/components/callout";
import type { CSSProperties, ReactNode } from "react";

// Over Fumadocs' container: a block that holds its float instead of a flex row,
// the page's body size instead of `text-sm`, the box's own left border in the
// kind's color in place of Fumadocs' separate accent bar, and the icon floated so
// the text starts right after it and wraps under it.
const FLOW_CLASSES = [
  "flow-root",
  "ps-3",
  "border-s-3",
  "border-s-(--callout-color)",
  "text-(length:--prose-text-size)",
  "[&>[role=none]]:hidden",
  "[&>svg]:float-start",
  "[&>svg]:me-2",
  "[&>svg]:mt-[0.25em]",
  "[&>div:last-child]:block",
].join(" ");

// A kind whose Fumadocs color clashes with another kind's takes a tone of ours.
const TONES: Partial<Record<CalloutType, string>> = { idea: "var(--callout-tip)" };

/**
 * A `> [!NOTE]`-style alert. Its icon shows the kind, so the kind's name is
 * read to screen readers but not shown, and the text runs on from the icon at
 * the body's size.
 */
export function GuideCallout({
  type,
  label,
  children,
}: {
  type?: CalloutType;
  label?: string;
  children?: ReactNode;
}): ReactNode {
  const tone = type ? TONES[type] : undefined;
  return (
    <CalloutContainer
      {...(type ? { type } : {})}
      {...(tone ? { style: { "--callout-color": tone } as CSSProperties } : {})}
      className={FLOW_CLASSES}
    >
      {label ? <span className="sr-only">{`${label}: `}</span> : null}
      <div className="prose-no-margin">{children}</div>
    </CalloutContainer>
  );
}
