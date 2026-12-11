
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
   * A tab is identified by what it shows: `uid` (always equal to `blockUid`) is the
   * page or block on screen. Set while it shows a block: the page containing it.
   */
  pageUid?: string;
  scrollTop?: number;
  pin: boolean;
};

export type CacheTab = {
  tabs: Tab[];
  activeTab?: Tab;
};
