import React from "react";
import { Icon, type IconName } from "@blueprintjs/core";
import type { Tab } from "./type";

export type TabIconDescriptor = (
  | { kind: "blueprint"; name: IconName }
  | { kind: "glyph"; text: string }
  | { kind: "svg"; path: string; viewBox?: string }
) & { color?: React.CSSProperties["color"] };

export type TabIconContext = {
  /** isBlock classifies uid, the tab's entity. blockUid is the currently
   * displayed route, which may be a zoomed block even in a page tab. */
  tab: Readonly<Pick<Tab, "uid" | "blockUid" | "pageUid" | "title"> & { isBlock: boolean }>;
  active: boolean;
  paneId: string;
};

/** Pass to TabStrip's resolveIcon prop in either layout. A future attribute
 * loader can pull :harc/_e from [":block/uid", tab.uid] outside render and
 * supply a synchronous lookup into its result here. */
export type TabIconResolver = (context: TabIconContext) => TabIconDescriptor | null | undefined;

export function TabIcon({ icon }: { icon: TabIconDescriptor }) {
  return (
    <span className="roam-tab-icon" aria-hidden="true" style={{ color: icon.color }}>
      {icon.kind === "blueprint" && <Icon icon={icon.name} size={16} />}
      {icon.kind === "glyph" && icon.text}
      {icon.kind === "svg" && (
        <svg width="16" height="16" viewBox={icon.viewBox ?? "0 0 24 24"} fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
          <path d={icon.path} />
        </svg>
      )}
    </span>
  );
}
