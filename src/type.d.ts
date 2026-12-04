
export type Command = {
  label: string;
  callback: () => void;
  "disable-hotkey"?: boolean;
  "default-hotkey"?: string;
};

export type Tab = {
  uid: string;
  title: string;
  blockUid: string;
  /**
   * Set only on block tabs (opened with Ctrl/Cmd+click on a block): `uid` is then
   * the block's UID (the tab identity) and this is the page that contains it.
   * Page tabs leave it unset, and their identity is the page UID.
   */
  pageUid?: string;
  scrollTop?: number;
  pin: boolean;
};

export type CacheTab = {
  tabs: Tab[];
  activeTab?: Tab;
  collapsedUids?: string[];
};
