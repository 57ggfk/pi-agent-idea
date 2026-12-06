import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../i18n/useT";
import { placeTooltip } from "../lib/tooltip";
import { truncateDescription, type PlusHoverInfo } from "../lib/plusMenu";

/**
 * The hover card of a plus-menu submenu entry (FR-6/FR-7).
 *
 * The one-line tooltip serves the buttons; this card carries what an entry
 * IS: the skill full name, its path under the user rule (project-relative,
 * ~-shortened or full — FR-5), its source and scope; a command full name,
 * its source (in place of the path it does not have — Q4) and its
 * description.
 *
 * The keyboard gets the same card: the composer drives it from the
 * highlight, so arrow keys review an entry without touching the pointer.
 *
 * Positioning reuses the tooltip measured-clamped geometry: the card is
 * sized after its content lands, then placed inside the tool window.
 */

/** Same delay as the tooltip: a card that snaps open under a moving
 *  pointer reads as flicker.
 */
const SHOW_DELAY_MS = 350;

export interface HoverInfoCardProps {
  /** What the highlighted entry is; null hides the card. */
  info: PlusHoverInfo | null;
  /** Selector of the highlighted submenu row — the anchor. */
  anchorSelector: string;
}

export default function HoverInfoCard({ info, anchorSelector }: HoverInfoCardProps) {
  const { t } = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const timer = useRef(0);

  // Show with the tooltip delay; hiding is immediate — a card the user
  // dismissed must not linger until the next hover.
  useEffect(() => {
    window.clearTimeout(timer.current);
    // No anchor — no card: a tooltip with nothing to anchor to would query
    // an empty selector on the very first positioning step.
    if (!info || !anchorSelector) {
      setShown(false);
      return;
    }
    timer.current = window.setTimeout(() => setShown(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(timer.current);
  }, [info, anchorSelector]);

  // A stale anchor is worse than no card: scroll and Esc retract it.
  useEffect(() => {
    if (!shown) return;
    const hide = () => setShown(false);
    window.addEventListener("scroll", hide, true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("scroll", hide, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [shown]);

  useLayoutEffect(() => {
    if (!shown || !anchorSelector) return;
    const card = ref.current;
    const anchor = document.querySelector(anchorSelector);
    if (!card || !anchor) {
      setShown(false);
      return;
    }
    const host = document.querySelector(".app");
    const bounds = (host ?? document.documentElement).getBoundingClientRect();
    const ar = anchor.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    const p = placeTooltip(
      { x: ar.x, y: ar.y, width: ar.width, height: ar.height },
      { width: cr.width, height: cr.height },
      { width: bounds.width, height: bounds.height },
    );
    // placeTooltip is viewport-relative; the card is fixed, so its top/left
    // are the measured values themselves.
    card.style.top = p.top + "px";
    card.style.left = p.left + "px";
  }, [shown, anchorSelector]);

  if (!shown || !info) return null;
  return (
    <div className="hover-info-card" data-testid="hover-info-card" ref={ref} role="tooltip">
      <div className="hover-info-card-title">{info.title}</div>
      {info.path ? (
        <div className="hover-info-card-row">
          <span className="hover-info-card-key">{t("plusHover.path")}</span>
          <span className="hover-info-card-value hover-info-card-path">{info.path}</span>
        </div>
      ) : null}
      {info.source ? (
        <div className="hover-info-card-row">
          <span className="hover-info-card-key">{t("plusHover.source")}</span>
          <span className="hover-info-card-value">{info.source}</span>
        </div>
      ) : null}
      {info.scope ? (
        <div className="hover-info-card-row">
          <span className="hover-info-card-key">{t("plusHover.scope")}</span>
          <span className="hover-info-card-value">{info.scope}</span>
        </div>
      ) : null}
      {info.description ? (
        <div className="hover-info-card-desc">{truncateDescription(info.description, 200)}</div>
      ) : null}
    </div>
  );
}